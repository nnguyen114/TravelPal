package com.travelpal.auth;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, UUID> {
    Optional<RefreshToken> findByTokenHash(String tokenHash);

    /**
     * Serializes everything that rotates or revokes a family until the transaction ends. Take it before touching any
     * token row, so a revoke always starts after a concurrent rotation has committed and sees its new token.
     */
    @Query(value = "select count(*) from (select pg_advisory_xact_lock(hashtextextended(cast(?1 as text), 0))) l", nativeQuery = true)
    long lockFamily(UUID familyId);

    @Modifying
    @Query("update RefreshToken t set t.revoked = true where t.familyId = ?1 and t.revoked = false")
    void revokeFamily(UUID familyId);

    /** 1 if this call used the token, 0 if it was already used. */
    @Modifying
    @Query("update RefreshToken t set t.revoked = true where t.id = ?1 and t.revoked = false")
    int claim(UUID id);

    @Query("select distinct t.familyId from RefreshToken t where t.userId = ?1 and t.revoked = false")
    List<UUID> activeFamilies(UUID userId);

    @Modifying
    @Query("delete from RefreshToken t where t.expiresAt < ?1")
    void deleteExpired(Instant now);
}
