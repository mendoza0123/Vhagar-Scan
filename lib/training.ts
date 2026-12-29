// Store POS training videos. One entry per video; the files live in public/training.
// A new video needs only a new entry here and a <TrainingVideo id="…" /> where it belongs.

export type TrainingPart = {
  title: string;
  file: string;   // served from public/
  length: string; // m:ss, as shown on screen
};

export type TrainingVideoEntry = {
  id: string;
  button: string;      // text on the button
  title: string;
  description: string;
  parts: readonly TrainingPart[];
};

export const TRAINING_VIDEOS = [
  {
    id: "make-a-bill",
    button: "How to bill",
    title: "Counter pe bill kaise banayein",
    description: "New bill → scan → customer → payment → charge → print",
    parts: [
      { title: "Counter pe bill kaise banayein", file: "/training/vhagar-store-pos-make-a-bill.mp4", length: "1:14" },
    ],
  },
  {
    id: "exchange-a-piece",
    button: "How to exchange",
    title: "Exchange kaise karein",
    description: "Purana piece lijiye, phir naya piece dijiye",
    parts: [
      { title: "Wapas aaya piece", file: "/training/vhagar-store-pos-exchange-part-1.mp4", length: "1:01" },
      { title: "Naya piece dijiye", file: "/training/vhagar-store-pos-exchange-part-2.mp4", length: "0:50" },
    ],
  },
] as const satisfies readonly TrainingVideoEntry[];

export type TrainingVideoId = (typeof TRAINING_VIDEOS)[number]["id"];

export function trainingVideo(id: TrainingVideoId): TrainingVideoEntry {
  return TRAINING_VIDEOS.find((v) => v.id === id)!;
}
