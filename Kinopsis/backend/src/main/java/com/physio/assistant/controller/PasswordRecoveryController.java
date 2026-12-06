package com.physio.assistant.controller;

import com.physio.assistant.dto.AuthDtos.*;
import com.physio.assistant.security.ClientIp;
import com.physio.assistant.service.PasswordRecoveryService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/**
 * Public password recovery for the website (/api/auth/** is open in SecurityConfig).
 * See PasswordRecoveryService for the flow and its protections.
 */
@RestController
@RequestMapping("/api/auth/password-recovery")
public class PasswordRecoveryController {

    private final PasswordRecoveryService recoveryService;

    public PasswordRecoveryController(PasswordRecoveryService recoveryService) {
        this.recoveryService = recoveryService;
    }

    @GetMapping("/channels")
    public RecoveryChannels channels() {
        return recoveryService.channels();
    }

    @PostMapping("/request")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public RecoveryRequested request(@Valid @RequestBody RecoveryRequest request, HttpServletRequest http) {
        return recoveryService.request(request, ClientIp.of(http));
    }

    @PostMapping("/verify")
    public RecoveryVerified verify(@Valid @RequestBody RecoveryVerifyRequest request, HttpServletRequest http) {
        return recoveryService.verify(request, ClientIp.of(http));
    }

    @PostMapping("/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reset(@Valid @RequestBody RecoveryResetRequest request, HttpServletRequest http) {
        recoveryService.reset(request, ClientIp.of(http));
    }
}
