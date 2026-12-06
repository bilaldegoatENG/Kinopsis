package com.physio.assistant.repository;

import com.physio.assistant.entity.PasswordResetCode;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import java.time.LocalDateTime;
import java.util.Optional;

public interface PasswordResetCodeRepository extends JpaRepository<PasswordResetCode, Long> {

    /** The newest code that is still open (not consumed, not expired). */
    @Query("select c from PasswordResetCode c where c.user.id = :userId and c.consumedAt is null and c.expiresAt > :now order by c.createdAt desc limit 1")
    Optional<PasswordResetCode> findLatestOpen(Long userId, LocalDateTime now);

    Optional<PasswordResetCode> findByResetTokenHash(String resetTokenHash);

    long countByUserIdAndCreatedAtAfter(Long userId, LocalDateTime since);

    /** Makes every outstanding code and reset token of the user unusable. */
    @Modifying
    @Query("update PasswordResetCode c set c.consumedAt = :now where c.user.id = :userId and c.consumedAt is null")
    int consumeAllForUser(Long userId, LocalDateTime now);
}
