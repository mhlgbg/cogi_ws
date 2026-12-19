export function resolveTenantRouteGuard({
  requireAuth,
  authStatus,
  isChecking,
  isAuthenticated,
}) {
  if (!requireAuth) return 'resolve-tenant'
  if (isChecking || authStatus === 'checking') return 'checking-auth'
  if (authStatus === 'error') return 'auth-error'
  if (!isAuthenticated) return 'redirect-login'
  return 'resolve-tenant'
}
