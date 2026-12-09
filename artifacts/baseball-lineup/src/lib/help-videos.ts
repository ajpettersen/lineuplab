import type { SportId } from "@workspace/sport-profiles";

/**
 * The help videos on the Help page. The files live in public/help-videos:
 * <id>.mp4 (the video), <id>.vtt (captions) and <id>.jpg (the still shown
 * before play). To redo a video, replace those files; nothing else changes.
 * They are kept out of the offline cache (see vite.config.ts).
 */
export interface HelpVideo {
  id: string;
  title: string;
  /** One line on what it covers. */
  about: string;
  /** Length in seconds, for the label. */
  seconds: number;
  sport: SportId;
}

export const HELP_VIDEOS: HelpVideo[] = [
  {
    id: "subs-page",
    title: "The Subs page",
    about: "Every sub for the rest of the game, and how to change one.",
    seconds: 39,
    sport: "basketball",
  },
];

export const helpVideosFor = (sport: SportId): HelpVideo[] => HELP_VIDEOS.filter((v) => v.sport === sport);

export const helpVideoFile = (id: string, ext: "mp4" | "vtt" | "jpg"): string =>
  `${import.meta.env.BASE_URL}help-videos/${id}.${ext}`;

export const videoLength = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
