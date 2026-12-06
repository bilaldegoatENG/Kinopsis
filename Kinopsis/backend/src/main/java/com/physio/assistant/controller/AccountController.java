package com.physio.assistant.controller;

import com.physio.assistant.service.AccountIdentityService;
import com.physio.assistant.service.AccountIdentityService.UsernameCheck;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * Helpers for the account-creation and editing forms (staff only: /api/accounts/** requires
 * THERAPIST or ADMIN in SecurityConfig). The server re-checks everything when the account is saved.
 */
@RestController
@RequestMapping("/api/accounts/usernames")
public class AccountController {

    private final AccountIdentityService identityService;

    public AccountController(AccountIdentityService identityService) {
        this.identityService = identityService;
    }

    /** First free username for a name: minna.zeidan, minna.zeidan2, ... */
    @GetMapping("/suggest")
    public Map<String, String> suggest(@RequestParam(defaultValue = "") String firstName,
                                       @RequestParam(defaultValue = "") String lastName) {
        return Map.of("username", identityService.suggestUsername(firstName, lastName));
    }

    /** Whether a typed username is valid and free. excludeUserId: the account being edited. */
    @GetMapping("/check")
    public UsernameCheck check(@RequestParam String username, @RequestParam(required = false) Long excludeUserId) {
        return identityService.checkUsername(username, excludeUserId);
    }
}
