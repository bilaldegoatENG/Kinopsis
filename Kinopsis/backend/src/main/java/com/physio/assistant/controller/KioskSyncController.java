package com.physio.assistant.controller;

import com.physio.assistant.dto.KioskDtos.KioskSessionUpload;
import com.physio.assistant.dto.KioskDtos.KioskSnapshot;
import com.physio.assistant.dto.SessionDtos.SessionReportResponse;
import com.physio.assistant.service.DeviceService;
import com.physio.assistant.service.KioskSyncService;
import jakarta.validation.Valid;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

/**
 * Offline sign-in support for registered UNO Q kiosks. Under /api/device/**, so every request
 * must carry a registered, ACTIVE device's X-Device-Id + X-Api-Key (DeviceApiKeyFilter,
 * ROLE_DEVICE); user tokens are rejected. Devices are registered by an administrator through
 * POST /api/admin/devices, and a lost kiosk is cut off by disabling its device record.
 */
@RestController
@RequestMapping("/api/device/kiosk")
public class KioskSyncController {

    private final KioskSyncService kioskSyncService;
    private final DeviceService deviceService;

    public KioskSyncController(KioskSyncService kioskSyncService, DeviceService deviceService) {
        this.kioskSyncService = kioskSyncService;
        this.deviceService = deviceService;
    }

    /** Active patients' sign-in data, programs and the exercise catalogue. Also counts as a heartbeat. */
    @GetMapping("/snapshot")
    public KioskSnapshot snapshot(Authentication auth) {
        deviceService.heartbeat(auth.getName());
        return kioskSyncService.snapshot(auth.getName());
    }

    /** Uploads a session the kiosk recorded offline, for the patient who performed it. */
    @PostMapping("/sessions")
    public SessionReportResponse uploadSession(@Valid @RequestBody KioskSessionUpload upload) {
        return kioskSyncService.uploadSession(upload);
    }
}
