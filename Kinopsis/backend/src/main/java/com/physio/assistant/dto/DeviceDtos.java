package com.physio.assistant.dto;

import com.physio.assistant.entity.Device;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public class DeviceDtos {

    public record RegisterDeviceRequest(@NotBlank String deviceId, @NotBlank String deviceName) {}

    public record RegisterDeviceResponse(String deviceId, String apiKey) {}

    public record HeartbeatRequest(@NotBlank String deviceId) {}

    public record DeviceStatusResponse(String deviceId, String deviceName, String status, String lastSeenAt) {}

    /** ACTIVE or DISABLED. A disabled device's key stops working immediately (e.g. a lost kiosk). */
    public record SetDeviceStatusRequest(@NotNull Device.Status status) {}
}
