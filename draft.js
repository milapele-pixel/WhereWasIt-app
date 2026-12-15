const fallback = "Unfortunately, we haven’t found your lost item yet.";
let generator;

async function opening() {
  generator ??= import("@huggingface/transformers").then(({ pipeline }) =>
    pipeline("text2text-generation", "Xenova/flan-t5-small", {
      revision: "311454e83bc784267fd7eef5940ee854144abbec",
      dtype: "q8",
    }),
  ).catch(() => null);
  const generate = await generator;
  if (!generate) return fallback;
  try {
    const [{ generated_text }] = await generate(
      "Paraphrase in a professional tone: We are sorry that we could not locate your lost item.",
      { max_new_tokens: 32 },
    );
    const text = generated_text.trim();
    // Keep an explicit negative and a single sentence, even if the model misreads the prompt.
    return /^(?:Unfortunately, we|We are sorry (?:that )?we) (?:could not|couldn't|were unable to) (?:find|locate) your (?:lost )?item(?: yet)?\.$/i.test(text)
      ? text
      : fallback;
  } catch {
    return fallback;
  }
}

export async function makeUpdateDraft(report) {
  const firstLine = await opening();
  const description = report.description.replace(/\s+/g, " ").trim().slice(0, 180);
  return {
    subject: "Update on your lost item · " + report.ref,
    body: `Hello,\n\n${firstLine}\n\nReported item: ${description}\n\nWe’ll contact you if we find it.\n\nGuest Services`,
    source: firstLine === fallback ? "fallback" : "ai",
  };
}
