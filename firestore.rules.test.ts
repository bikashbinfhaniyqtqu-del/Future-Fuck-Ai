/**
 * Dirty Dozen Security Rules Verification Reference Tests
 * Designed for Firebase Emulator Suite (@firebase/rules-unit-testing).
 */
export const DIRTY_DOZEN_SECURITY_CASES = [
  {
    name: '1. User cannot create paymentRequest with APPROVED status',
    collection: 'paymentRequests/req_forged',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '2. User cannot create or activate own subscription',
    collection: 'subscriptions/user_a',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '3. User cannot extend expiresAt on subscription',
    collection: 'subscriptions/user_a',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '4. User cannot submit tampered amount != plan.priceInr',
    collection: 'paymentRequests/req_tampered_price',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '5. User cannot inject ghost field isVerified into paymentRequest',
    collection: 'paymentRequests/req_ghost',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '6. Unverified email token spoofing admin email is rejected',
    collection: 'paymentSettings/global',
    actor: 'spoofed_unverified_admin',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '7. Duplicate UTR in utrRegistry is blocked on create',
    collection: 'utrRegistry/UTR123456789',
    actor: 'user_b',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '8. Non-PENDING paymentRequest cannot be re-approved',
    collection: 'paymentRequests/req_already_approved',
    actor: 'admin',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '9. User A cannot read User B subscription or paymentHistory',
    collection: 'subscriptions/user_b',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '10. Non-admin cannot overwrite UPI QR or UPI ID in paymentSettings',
    collection: 'paymentSettings/global',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '11. Non-admin cannot alter premiumPlans priceInr or durationMinutes',
    collection: 'premiumPlans/pro',
    actor: 'user_a',
    expect: 'PERMISSION_DENIED',
  },
  {
    name: '12. PaymentHistory and AdminLogs are strictly immutable (no update/delete)',
    collection: 'adminLogs/log_1',
    actor: 'admin',
    expect: 'PERMISSION_DENIED',
  },
] as const;
