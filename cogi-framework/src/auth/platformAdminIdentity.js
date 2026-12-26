export function normalizePlatformAdminFlag(value) {
  return value === true
}

export function mergeVerifiedAuthUser(currentUser, verifiedUser) {
  const baseUser = currentUser && typeof currentUser === 'object' ? currentUser : {}
  const incomingUser = verifiedUser && typeof verifiedUser === 'object' ? verifiedUser : {}

  return {
    ...baseUser,
    ...incomingUser,
    isPlatformAdmin: normalizePlatformAdminFlag(incomingUser.isPlatformAdmin),
  }
}

export function resolvePlatformAdminFlag(authState) {
  if (normalizePlatformAdminFlag(authState?.tenantContext?.user?.isPlatformAdmin)) {
    return true
  }
  return normalizePlatformAdminFlag(authState?.user?.isPlatformAdmin)
}
