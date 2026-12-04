package com.physio.assistant.controller;

import com.physio.assistant.dto.AdminDtos.AdminUserResponse;
import com.physio.assistant.dto.AdminDtos.AssignTherapistRequest;
import com.physio.assistant.dto.AdminDtos.TherapistOption;
import com.physio.assistant.exception.ApiException;
import com.physio.assistant.security.AuthPrincipal;
import com.physio.assistant.security.CurrentUser;
import com.physio.assistant.service.AdminService;
import com.physio.assistant.service.PatientAccessPolicy;
import jakarta.validation.Valid;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * A physiotherapist hands one of their patients over to a colleague (admins can for any patient).
 * Same effect as the admin reassignment: pending reviews follow the patient, both are notified,
 * and it is audited. Staff only (/api/therapist/** in SecurityConfig).
 */
@RestController
@RequestMapping("/api/therapist")
public class PatientTransferController {

    private final AdminService adminService;
    private final PatientAccessPolicy accessPolicy;

    public PatientTransferController(AdminService adminService, PatientAccessPolicy accessPolicy) {
        this.adminService = adminService;
        this.accessPolicy = accessPolicy;
    }

    @GetMapping("/colleagues")
    public List<TherapistOption> colleagues(Authentication auth) {
        return adminService.activeTherapists(CurrentUser.of(auth).userId());
    }

    @PutMapping("/patients/{patientId}/therapist")
    public AdminUserResponse transfer(Authentication auth, @PathVariable Long patientId, @Valid @RequestBody AssignTherapistRequest body) {
        AuthPrincipal me = CurrentUser.of(auth);
        accessPolicy.requireAccessiblePatient(me, patientId); // own patients only (404 otherwise); admins: any
        if (body.therapistId() == null) throw ApiException.badRequest("Choose the physiotherapist to transfer the patient to");
        return adminService.assignTherapist(me, patientId, body);
    }
}
