package com.physio.assistant.video;

import com.physio.assistant.exception.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/**
 * Fetches a YouTube video to a temporary folder so the therapist's browser can run the pose
 * model over it ("New exercise from video"). Browsers cannot read the pixels of a YouTube
 * player, so the server fetches the file once and streams it back; it is deleted right after.
 * Nothing is kept: only the joint-angle curves the browser extracts are ever saved.
 *
 * Uses the yt-dlp command-line tool (installed in the Docker image; configurable with
 * YOUTUBE_DOWNLOADER). Only for videos the clinic owns or has permission to use.
 */
@Component
public class YouTubeVideoDownloader {

    private static final Logger log = LoggerFactory.getLogger(YouTubeVideoDownloader.class);

    private final String executable;
    private final int maxSeconds;
    private final int maxMegabytes;
    private final int timeoutSeconds;

    public YouTubeVideoDownloader(@Value("${app.youtube.downloader:yt-dlp}") String executable,
                                  @Value("${app.youtube.import-max-seconds:180}") int maxSeconds,
                                  @Value("${app.youtube.import-max-megabytes:150}") int maxMegabytes,
                                  @Value("${app.youtube.import-timeout-seconds:180}") int timeoutSeconds) {
        this.executable = executable;
        this.maxSeconds = maxSeconds;
        this.maxMegabytes = maxMegabytes;
        this.timeoutSeconds = timeoutSeconds;
    }

    /** A downloaded file inside its own temporary folder; call {@link #delete()} when done. */
    public record Download(Path file, Path folder) {
        public void delete() {
            deleteQuietly(folder);
        }
    }

    public Download download(String rawUrl) {
        String videoId = YouTubeUrls.extractVideoId(rawUrl)
                .orElseThrow(() -> ApiException.badRequest("Paste a YouTube link (youtube.com/watch?v=…, youtu.be/… or youtube.com/shorts/…)."));
        Path folder;
        try {
            folder = Files.createTempDirectory("yt-import-");
        } catch (IOException e) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The server could not prepare the video import.");
        }
        List<String> command = List.of(
                executable,
                "--no-playlist", "--no-progress", "--quiet", "--no-warnings",
                // A single MP4 file with picture (no merging, so no ffmpeg needed); 720p is plenty for pose.
                "-f", "best[ext=mp4][vcodec!=none][height<=720]/best[ext=mp4][vcodec!=none]",
                "--max-filesize", maxMegabytes + "M",
                "--match-filter", "duration <= " + maxSeconds + " & !is_live",
                "-o", folder.resolve("video.%(ext)s").toString(),
                "https://www.youtube.com/watch?v=" + videoId);
        Process process;
        try {
            process = new ProcessBuilder(command).redirectErrorStream(true)
                    .redirectOutput(folder.resolve("yt-dlp.log").toFile()).start();
        } catch (IOException e) {
            deleteQuietly(folder);
            log.warn("YouTube import unavailable: cannot run '{}': {}", executable, e.getMessage());
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "YouTube import is not set up on this server. Download the video and choose the file instead.");
        }
        try {
            if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                deleteQuietly(folder);
                throw new ApiException(HttpStatus.GATEWAY_TIMEOUT, "Fetching the video took too long. Try a shorter video or upload the file.");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
            deleteQuietly(folder);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The video import was interrupted.");
        }
        Path file = findVideo(folder);
        if (process.exitValue() != 0 || file == null) {
            log.info("YouTube import of {} failed (exit {}).", videoId, process.exitValue());
            deleteQuietly(folder);
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "This video could not be imported. It may be private, age-restricted, "
                    + "longer than " + (maxSeconds / 60) + " minutes, or not available as MP4. Download it and choose the file instead.");
        }
        return new Download(file, folder);
    }

    private static Path findVideo(Path folder) {
        try (Stream<Path> files = Files.list(folder)) {
            return files.filter(p -> p.getFileName().toString().startsWith("video.") && !p.getFileName().toString().endsWith(".part"))
                    .filter(p -> p.toFile().length() > 0)
                    .findFirst().orElse(null);
        } catch (IOException e) {
            return null;
        }
    }

    private static void deleteQuietly(Path folder) {
        if (folder == null) return;
        try (Stream<Path> paths = Files.walk(folder)) {
            paths.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        } catch (IOException ignored) {
            // temp folder: the OS cleans it up eventually
        }
    }
}
