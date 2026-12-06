package com.physio.assistant.repository;

import com.physio.assistant.entity.User;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, Long> {
    Optional<User> findByEmail(String email);
    Optional<User> findByEmailIgnoreCase(String email);
    boolean existsByEmail(String email);
    boolean existsByEmailIgnoreCase(String email);
    List<User> findByEmailEndingWithIgnoreCase(String suffix);
    List<User> findByTherapistIdOrderByLastNameAscFirstNameAsc(Long therapistId);
    List<User> findByRoleOrderByLastNameAscFirstNameAsc(User.Role role);
    List<User> findAllByOrderByLastNameAscFirstNameAsc();
    long countByRole(User.Role role);
    long countByRoleAndStatus(User.Role role, User.Status status);
    long countByTherapistId(Long therapistId);

    /** Usernames are stored lowercase, so callers pass a normalised value. */
    Optional<User> findByUsername(String username);
    boolean existsByUsername(String username);

    /** Usernames starting with a suggestion's base, to pick the next free number in one query. */
    @Query("select u.username from User u where u.username like concat(:prefix, '%')")
    List<String> findUsernamesStartingWith(String prefix);

    Optional<User> findByPhone(String phone);

    /** Locks every administrator row: two admins deleting each other at once cannot leave none. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from User u where u.role = com.physio.assistant.entity.User.Role.ADMIN")
    List<User> lockAdmins();
}
