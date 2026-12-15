import { createHash } from 'node:crypto';

const modelId = 'Xenova/clip-vit-base-patch16';
const revision = '342fdf2f67aded64d138ff074745fb4a5d2bba5f';
const modelOptions = { revision, device: 'cpu', dtype: 'q8' };
const embeddings = new Map();
const ignored = new Set('a an and the my i is it was lost found with near very small large item object color colour red orange yellow green blue purple pink white black brown gray grey'.split(' '));
const aliases = { backpacks: 'backpack', rucksack: 'backpack', rucksacks: 'backpack', waterbottle: 'bottle', bottles: 'bottle', cellphone: 'phone', phones: 'phone', keys: 'key' };
const itemTypes = [
  'backpack', 'handbag', 'tote bag', 'wallet', 'set of keys', 'phone', 'phone case', 'power bank',
  'pair of headphones', 'earbud charging case', 'water bottle', 'travel mug', 'pair of sunglasses',
  'pair of glasses', 'camera', 'wristwatch', 'bracelet', 'ring', 'hat', 'baseball cap', 'scarf',
  'coat', 'jacket', 'sweater', 'hoodie', 'shirt', 'pair of gloves', 'umbrella', 'shoe',
  'stuffed toy', 'book', 'piece of patterned fabric',
];
const unrelatedTypes = [
  'landscape', 'building', 'empty surface', 'plain background', 'blurry image', 'person posing',
  'crowd', 'pet', 'plate of food', 'vehicle', 'screenshot', 'printed document',
];
const colors = ['black', 'white', 'gray', 'brown', 'beige', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];
const clothingPrompts = {
  'coat hanging on display': 'coat',
  'short jacket with sleeves': 'jacket',
  'knit sweater with sleeves': 'sweater',
  'long scarf worn around the neck': 'scarf',
  'fur shawl wrapped around the shoulders': 'shawl',
};
const fabricTypes = new Set(['coat', 'jacket', 'sweater', 'hoodie', 'shirt', 'scarf', 'shawl', 'hat', 'garment', 'piece of patterned fabric']);
const patternPrompts = ['patterned', 'striped', 'plaid', 'floral'];
let models;
let retryAfter = 0;
let itemTypeVectors;

async function loadModels() {
  if (Date.now() < retryAfter) throw new Error('Image analysis is temporarily unavailable');
  models ??= (async () => {
    const {
      AutoTokenizer, AutoProcessor, CLIPTextModelWithProjection,
      CLIPVisionModelWithProjection, RawImage,
    } = await import('@huggingface/transformers');
    const [tokenizer, processor, textModel, visionModel] = await Promise.all([
      AutoTokenizer.from_pretrained(modelId, { revision }),
      AutoProcessor.from_pretrained(modelId, { revision }),
      CLIPTextModelWithProjection.from_pretrained(modelId, modelOptions),
      CLIPVisionModelWithProjection.from_pretrained(modelId, modelOptions),
    ]);
    return { tokenizer, processor, textModel, visionModel, RawImage };
  })().catch(error => {
    retryAfter = Date.now() + 30_000;
    models = undefined;
    console.warn(`WhereWasIt could not load its image model (${error.name}).`);
    throw error;
  });
  return models;
}

async function computeEmbedding(kind, value) {
  const { tokenizer, processor, textModel, visionModel, RawImage } = await loadModels();
  let vector;
  if (kind === 'photo') {
    const imageData = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(value);
    if (!imageData) throw new Error('Unsupported image data');
    const blob = new Blob([Buffer.from(imageData[2], 'base64')], { type: imageData[1] });
    const inputs = await processor(await RawImage.fromBlob(blob));
    vector = (await visionModel(inputs)).image_embeds.data;
  } else {
    const inputs = tokenizer(`a photo of ${value}`, { padding: true, truncation: true });
    vector = (await textModel(inputs)).text_embeds.data;
  }
  return normalize(vector);
}

function normalize(vector) {
  const length = Math.hypot(...vector);
  if (vector.length !== 512 || !Number.isFinite(length) || length === 0) {
    throw new Error('Unexpected image matching result');
  }
  return Float32Array.from(vector, number => number / length);
}

function embedding(kind, value) {
  if (!value) return null;
  const key = createHash('sha256').update(kind).update('\0').update(value).digest('hex');
  if (!embeddings.has(key)) {
    if (embeddings.size >= 128) embeddings.delete(embeddings.keys().next().value);
    embeddings.set(key, computeEmbedding(kind, value).catch(() => {
      embeddings.delete(key);
      return null;
    }));
  }
  return embeddings.get(key);
}

function cosine(a, b) {
  return a.reduce((score, value, index) => score + value * b[index], 0);
}

async function descriptionVectors(labels) {
  const { tokenizer, textModel } = await loadModels();
  const prompts = labels.map(label => `a photo of ${/^[aeiou]/.test(label) ? 'an' : 'a'} ${label}`);
  const inputs = tokenizer(prompts, { padding: true, truncation: true });
  const { text_embeds: result } = await textModel(inputs);
  const size = result.dims[1];
  return labels.map((label, index) => ({
    label, vector: normalize(result.data.subarray(index * size, (index + 1) * size)),
  }));
}

function rankDescriptions(image, entries) {
  return entries.map(({ label, vector }) => ({ label, score: cosine(image, vector) }))
    .sort((a, b) => b.score - a.score);
}

async function detailsFor(image, type) {
  const labels = colors.map(color => `${color} ${type}`);
  const patterns = fabricTypes.has(type) && type !== 'piece of patterned fabric';
  if (patterns) {
    labels.push(`orange and brown patterned ${type}`, ...patternPrompts.map(pattern => `${pattern} ${type}`), `plain ${type}`);
  }
  const entries = await descriptionVectors(labels);
  const [color, nextColor] = rankDescriptions(image, entries.slice(0, colors.length));
  const colorPrefix = color.score - nextColor.score >= 0.006 ? `${color.label.split(' ')[0]} ` : '';
  if (patterns) {
    const plain = cosine(image, entries.at(-1).vector);
    const [pattern] = rankDescriptions(image, entries.slice(colors.length, -1));
    if (pattern.score - Math.max(plain, color.score) >= 0.012) {
      return pattern.label.startsWith('orange and brown') ? pattern.label : `${colorPrefix}${pattern.label}`;
    }
  }
  return `${colorPrefix}${type}`;
}

async function photoType(photo) {
  if (typeof photo !== 'string' || !photo.startsWith('data:image/')) return '';
  try {
    const image = await embedding('photo', photo);
    if (!image) return '';
    itemTypeVectors ??= descriptionVectors([...itemTypes, ...Object.keys(clothingPrompts), ...unrelatedTypes]).catch(error => {
      itemTypeVectors = undefined;
      throw error;
    });
    const ranked = rankDescriptions(image, await itemTypeVectors)
      .map(item => ({ ...item, label: clothingPrompts[item.label] ?? item.label }));
    const best = ranked.find(item => !unrelatedTypes.includes(item.label));
    const unrelated = ranked.find(item => unrelatedTypes.includes(item.label));
    if (best.score < 0.23 || best.score - unrelated.score < 0.012) return '';
    const runnerUp = ranked.find(item => item.label !== best.label && fabricTypes.has(item.label));
    return fabricTypes.has(best.label) && runnerUp && best.score - runnerUp.score < 0.008
      ? 'garment' : best.label;
  } catch {
    return '';
  }
}

export async function describe(photo) {
  try {
    const type = await photoType(photo);
    if (!type) return '';
    const image = await embedding('photo', photo);
    const suggestion = await detailsFor(image, type);
    return suggestion.charAt(0).toUpperCase() + suggestion.slice(1);
  } catch {
    return '';
  }
}

// Treat closely related names as compatible. Ambiguous descriptions get no veto.
const categories = [
  /\b(?:plush(?:ies|ie|es)?|stuffed (?:animals?|toys?)|soft toys?|tedd(?:y|ies)|cuddly toys?)\b/i,
  /\b(?:bottles?|waterbottles?|flasks?|tumblers?|mugs?|thermos|canteens?)\b/i,
  /\b(?:backpacks?|rucksacks?|handbags?|bags?|purses?|satchels?)\b/i,
  /\bwallets?\b/i,
  /\b(?:keys?|keychains?|keyrings?)\b/i,
  /\b(?:phones?|cellphones?|smartphones?|iphones?)\b/i,
  /\b(?:power banks?|chargers?)\b/i,
  /\b(?:headphones|earbuds?|airpods?|earphones)\b/i,
  /\b(?:sunglasses|glasses|eyeglasses)\b/i,
  /\bcameras?\b/i,
  /\b(?:wrist)?watch(?:es)?\b/i,
  /\b(?:bracelets?|rings?|necklaces?|earrings?)\b/i,
  /\b(?:hats?|caps?|beanies?)\b/i,
  /\b(?:scarfs?|scarves|shawls?)\b/i,
  /\b(?:coats?|jackets?|sweaters?|hoodies?|shirts?|garments?)\b/i,
  /\bgloves?\b/i,
  /\bumbrellas?\b/i,
  /\b(?:shoes?|sneakers?|trainers?|boots?)\b/i,
  /\bbooks?\b/i,
];

async function category(record) {
  const hits = categories.filter(pattern => pattern.test(record.description ?? ''));
  if (hits.length > 1) return null;
  if (hits.length === 1 || !record.photo) return hits[0];
  const inferred = await photoType(record.photo);
  return categories.find(pattern => pattern.test(inferred));
}

export async function conflictingTypes(report, find) {
  const left = await category(report);
  if (!left) return false;
  const right = await category(find);
  return Boolean(right && left !== right);
}

function words(description = '') {
  return new Set((description.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => !ignored.has(word))
    .map(word => aliases[word] ?? word));
}

function descriptionMatch(first, second) {
  const left = words(first);
  const right = words(second);
  const shared = [...left].filter(word => right.has(word)).length;
  return shared ? (2 * shared) / (left.size + right.size) : 0;
}

async function visualMatch(report, find) {
  if (!report.photo && !find.photo) return null;
  const [reportPhoto, findPhoto] = await Promise.all([
    embedding('photo', report.photo), embedding('photo', find.photo),
  ]);
  if (reportPhoto && findPhoto) {
    return { score: cosine(reportPhoto, findPhoto), minimum: 0.72, label: 'Photo-to-photo suggestion' };
  }
  const photo = reportPhoto ?? findPhoto;
  const description = reportPhoto ? find.description : report.description;
  const text = photo && await embedding('text', description);
  if (text) {
    return { score: cosine(photo, text), minimum: 0.27, label: 'Photo-to-description suggestion' };
  }
  return { score: null };
}

function agrees(first, second) {
  return Boolean(first?.trim() && first.trim().toLowerCase() === second?.trim().toLowerCase());
}

export async function matches(report, finds) {
  const candidates = [];
  for (const find of finds) {
    if (await conflictingTypes(report, find)) continue;
    const text = descriptionMatch(report.description, find.description);
    const image = await visualMatch(report, find);
    const visualMatchStrength = image?.score >= image?.minimum
      ? 1 + (image.score - image.minimum) / (1 - image.minimum)
      : 0;
    if (text < 0.3 && !visualMatchStrength) continue;

    const visual = visualMatchStrength ? image.label
      : image?.score === null ? 'Description match · Image analysis unavailable'
      : 'Description match';
    const score = visualMatchStrength + text * 0.75
      + Number(agrees(report.place, find.place)) * 0.1
      + Number(agrees(report.date, find.date)) * 0.05
      + Number(agrees(report.clock, find.clock)) * 0.05
      + Number(agrees(report.time, find.time)) * 0.05;
    candidates.push({ find: { ...find, visual }, score });
  }
  return candidates.sort((a, b) => b.score - a.score).map(candidate => candidate.find);
}
