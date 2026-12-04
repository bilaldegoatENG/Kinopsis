package com.physio.assistant.controller;

import com.physio.assistant.video.YouTubeVideoDownloader;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;

import java.io.FilterInputStream;
import java.io.IOException;
import java.nio.file.Files;

/**
 * "New exercise from video" with a YouTube link: streams the video back to the therapist's
 * browser for pose extraction, then deletes it. Staff only (/api/therapist/** in SecurityConfig).
 */
@RestController
@RequestMapping("/api/therapist/reference-videos")
public class ReferenceVideoController {

    public record YouTubeImportRequest(@NotBlank(message = "Paste a YouTube link") @Size(max = 500) String url) {}

    private final YouTubeVideoDownloader downloader;

    public ReferenceVideoController(YouTubeVideoDownloader downloader) {
        this.downloader = downloader;
    }

    @PostMapping("/youtube")
    public ResponseEntity<Resource> importFromYouTube(@Valid @RequestBody YouTubeImportRequest body) throws IOException {
        YouTubeVideoDownloader.Download download = downloader.download(body.url());
        long size;
        FilterInputStream in;
        try {
            size = Files.size(download.file());
            // Written synchronously by Spring; closing the stream deletes the file (never kept on the server).
            in = new FilterInputStream(Files.newInputStream(download.file())) {
                @Override
                public void close() throws IOException {
                    try {
                        super.close();
                    } finally {
                        download.delete();
                    }
                }
            };
        } catch (IOException e) {
            download.delete();
            throw e;
        }
        Resource stream = new InputStreamResource(in) {
            @Override
            public long contentLength() {
                return size;
            }
        };
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("video/mp4"))
                .contentLength(size)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(stream);
    }
}
