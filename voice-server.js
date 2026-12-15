import { pipeline } from "@huggingface/transformers";

let recognizer;
let queue = Promise.resolve();

export async function transcribe(buffer) {
  if (!buffer.length || buffer.length % 4 || buffer.length > 30 * 16000 * 4)
    throw new Error("Please record up to 30 seconds of audio.");
  const samples = new Float32Array(
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length),
  );
  if (
    !samples.every(Number.isFinite) ||
    !samples.some((v) => Math.abs(v) > 0.003)
  )
    throw new Error("No sound detected. Check your microphone and try again.");
  const job = queue.then(async () => {
    recognizer ??= await pipeline(
      "automatic-speech-recognition",
      "Xenova/whisper-tiny.en",
      {
        device: "cpu",
        dtype: "q8",
        revision: "79fb389fc764e7c395bd330e9531d9d32ada7049",
      },
    );
    const result = await recognizer(samples);
    return result.text.trim();
  });
  queue = job.catch(() => {});
  return job;
}
