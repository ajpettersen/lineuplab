import { useState } from "react";
import { Play, Video } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { helpVideoFile, videoLength, type HelpVideo } from "@/lib/help-videos";

/**
 * Help → Videos. Each video is only a small still until the coach taps play;
 * the video file itself is fetched then, not before. Captions are on to start
 * with, since a gym is loud and a bench is quiet.
 */
export function HelpVideos({ videos }: { videos: HelpVideo[] }) {
  if (videos.length === 0) return null;
  return (
    <Card data-testid="card-help-videos">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Video className="h-4 w-4 text-primary" />
          Videos
        </CardTitle>
        <p className="mt-1 text-xs text-muted-foreground">Short walkthroughs with a voice-over and captions. They need a connection.</p>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-4 sm:grid-cols-2">
          {videos.map((v) => (
            <li key={v.id}>
              <HelpVideoPlayer video={v} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function HelpVideoPlayer({ video }: { video: HelpVideo }) {
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div data-testid={`help-video-${video.id}`}>
      <div className="relative aspect-[1180/746] overflow-hidden rounded-md border bg-muted">
        {failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
            <p className="text-sm font-semibold">This video didn't load.</p>
            <p className="text-xs text-muted-foreground">Videos need a connection. Check yours, then try again.</p>
            <button
              type="button"
              className="mt-1 h-11 rounded-md border px-4 text-sm font-semibold hover:bg-background"
              onClick={() => setFailed(false)}
            >
              Try again
            </button>
          </div>
        ) : started ? (
          <video
            className="h-full w-full bg-black"
            controls
            autoPlay
            playsInline
            preload="auto"
            poster={helpVideoFile(video.id, "jpg")}
            aria-label={video.title}
            onError={() => setFailed(true)}
          >
            <source src={helpVideoFile(video.id, "mp4")} type="video/mp4" onError={() => setFailed(true)} />
            <track kind="captions" srcLang="en" label="English" src={helpVideoFile(video.id, "vtt")} default />
          </video>
        ) : (
          <button
            type="button"
            onClick={() => setStarted(true)}
            aria-label={`Play video: ${video.title} (${videoLength(video.seconds)})`}
            className="group relative block h-full w-full"
          >
            <img src={helpVideoFile(video.id, "jpg")} alt="" loading="lazy" className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors group-hover:bg-black/35">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg">
                <Play className="ml-1 h-7 w-7" fill="currentColor" />
              </span>
            </span>
            <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-white">
              {videoLength(video.seconds)}
            </span>
          </button>
        )}
      </div>
      <div className="mt-2 text-sm font-semibold">{video.title}</div>
      <p className="text-xs text-muted-foreground">{video.about}</p>
    </div>
  );
}
