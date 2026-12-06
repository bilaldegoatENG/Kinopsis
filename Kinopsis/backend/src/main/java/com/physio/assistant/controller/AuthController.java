package com.physio.assistant.controller;

import com.physio.assistant.dto.AuthDtos.*;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.security.ClientIp;
import com.physio.assistant.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    /**
     * Self-registration is closed: every account (patient, physiotherapist, admin) is created
     * by an administrator through /api/admin/users. The route stays so old app builds get a
     * clear answer instead of a generic error.
     */
    @PostMapping("/register")
    public void register() {
        throw ApiException.forbidden("Accounts are created by your clinic's administrator. Ask them to set one up for you.");
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        return authService.login(request, ClientIp.of(http));
    }

    /** Dedicated UNO Q sign-in. Only active patient accounts are accepted; staff use the website. */
    @PostMapping("/kiosk-login")
    public AuthResponse kioskLogin(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        return authService.kioskLogin(request, ClientIp.of(http));
    }

    @PostMapping("/refresh")
    public AuthResponse refresh(@Valid @RequestBody RefreshRequest request) {
        return authService.refresh(request);
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(@Valid @RequestBody RefreshRequest request) {
        authService.logout(request);
    }
}
