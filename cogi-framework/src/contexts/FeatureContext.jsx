import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import api from '../api/axios'
import { useAuth } from './AuthContext'
import { useTenant } from './TenantContext'

const FeatureContext = createContext(null)
const FEATURE_CONTEXT_STORAGE_KEY = 'featureContext'

function readFeatureContextFromStorage(tenantCode, userId) {
  if (!tenantCode) return null

  const raw = localStorage.getItem(FEATURE_CONTEXT_STORAGE_KEY)
  if (!raw) return null

  try {
    const parsed = JSON.parse(raw)
    const storedTenantCode = String(parsed?.tenant?.code || '').trim().toLowerCase()
    const sessionUserId = parsed?._session?.userId
    if (!parsed?._session || sessionUserId === null || sessionUserId === undefined) {
      return null
    }
    if (Number(sessionUserId) !== Number(userId)) {
      return null
    }
    if (storedTenantCode && storedTenantCode === tenantCode) {
      return parsed
    }
  } catch {
    return null
  }

  return null
}

export function useFeature() {
  return useContext(FeatureContext)
}

export default function FeatureProvider({ children }) {
  const auth = useAuth()
  const tenant = useTenant()

  const tenantCode = String(tenant?.currentTenant?.tenantCode || '').trim().toLowerCase()

  const [featureContext, setFeatureContext] = useState(() => readFeatureContextFromStorage(tenantCode, auth?.user?.id))
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [errorKind, setErrorKind] = useState('')
  const requestGeneration = useMemo(() => ({ current: 0 }), [])
  const abortRef = useRef(null)

  const clearFeatureContext = useCallback(() => {
    requestGeneration.current += 1
    if (abortRef.current) abortRef.current.abort()
    localStorage.removeItem(FEATURE_CONTEXT_STORAGE_KEY)
    setFeatureContext(null)
    setStatus('idle')
    setError('')
    setErrorKind('')
  }, [abortRef, requestGeneration])

  const loadFeatureContext = useCallback(async () => {
    if (!tenantCode) {
      clearFeatureContext()
      return null
    }

    const token = auth?.token || localStorage.getItem('authJwt')
    if (!token) {
      clearFeatureContext()
      return null
    }

    const generation = ++requestGeneration.current
    if (abortRef.current) abortRef.current.abort()
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    abortRef.current = controller
    setStatus('loading')
    setError('')
    setErrorKind('')

    try {
      const response = await api.get('/my-feature-context', {
        signal: controller?.signal,
      })

      if (generation !== requestGeneration.current) return null

      const nextContext = response?.data || null
      if (!nextContext || typeof nextContext !== 'object') {
        throw new Error('Invalid feature context response')
      }

      const responseTenantCode = String(nextContext?.tenant?.code || '').trim().toLowerCase()
      if (responseTenantCode && responseTenantCode !== tenantCode) {
        throw new Error('Feature context tenant mismatch')
      }

      setFeatureContext(nextContext)
      setStatus('loaded')
      setErrorKind('')
      localStorage.setItem(FEATURE_CONTEXT_STORAGE_KEY, JSON.stringify({
        ...nextContext,
        _session: {
          userId: auth?.user?.id ?? null,
          tenantCode,
        },
      }))
      return nextContext
    } catch (requestError) {
      if (requestError?.code === 'ERR_CANCELED') return null
      if (generation !== requestGeneration.current) return null

      const statusCode = requestError?.response?.status
      let nextErrorKind = 'system'
      if (statusCode === 401) nextErrorKind = 'unauthorized'
      if (statusCode === 403) nextErrorKind = 'tenant_not_member'
      if (statusCode === 404) nextErrorKind = 'tenant_not_found'
      if (!requestError?.response) nextErrorKind = 'network'

      const message = requestError?.response?.data?.error?.message
        || requestError?.response?.data?.message
        || 'Không thể tải feature context.'
      setStatus(statusCode === 401 ? 'unauthorized' : 'error')
      setErrorKind(nextErrorKind)
      setError(message)
      setFeatureContext(null)
      localStorage.removeItem(FEATURE_CONTEXT_STORAGE_KEY)
      return null
    }
  }, [abortRef, auth?.token, auth?.user?.id, clearFeatureContext, requestGeneration, tenantCode])

  useEffect(() => {
    if (auth?.status === 'checking' || auth?.isChecking) {
      setStatus('loading')
      setError('')
      setErrorKind('')
      return
    }

    if (!auth?.isAuthenticated || !tenantCode) {
      clearFeatureContext()
      return
    }

    const cached = readFeatureContextFromStorage(tenantCode, auth?.user?.id)
    if (cached) {
      setFeatureContext(cached)
    }

    loadFeatureContext()
  }, [auth?.status, auth?.isChecking, auth?.isAuthenticated, auth?.user?.id, tenantCode, clearFeatureContext, loadFeatureContext])

  const tenantScopedFeatureContext = useMemo(() => {
    if (!featureContext || !tenantCode) return null
    const contextTenantCode = String(featureContext?.tenant?.code || '').trim().toLowerCase()
    const sessionTenantCode = String(featureContext?._session?.tenantCode || '').trim().toLowerCase()
    if (contextTenantCode && contextTenantCode !== tenantCode) return null
    if (sessionTenantCode && sessionTenantCode !== tenantCode) return null
    return featureContext
  }, [featureContext, tenantCode])

  const effectiveStatus = tenantScopedFeatureContext ? status : (tenantCode ? 'loading' : 'idle')

  const features = useMemo(
    () => (Array.isArray(tenantScopedFeatureContext?.features) ? tenantScopedFeatureContext.features : []),
    [tenantScopedFeatureContext],
  )

  const featureGroups = useMemo(
    () => (Array.isArray(tenantScopedFeatureContext?.featureGroups) ? tenantScopedFeatureContext.featureGroups : []),
    [tenantScopedFeatureContext],
  )

  const roles = useMemo(
    () => (Array.isArray(tenantScopedFeatureContext?.roles) ? tenantScopedFeatureContext.roles : []),
    [tenantScopedFeatureContext],
  )

  const hasFeature = useCallback(
    (featureKey) => {
      if (!featureKey) return false
      const key = String(featureKey).trim().toLowerCase()
      if (!key) return false

      return features.some((item) => String(item?.key || '').trim().toLowerCase() === key)
    },
    [features],
  )

  const getFeature = useCallback(
    (featureKey) => {
      if (!featureKey) return null
      const key = String(featureKey).trim().toLowerCase()
      if (!key) return null

      return features.find((item) => String(item?.key || '').trim().toLowerCase() === key) || null
    },
    [features],
  )

  const value = useMemo(
    () => ({
      featureContext: tenantScopedFeatureContext,
      featureGroups,
      features,
      roles,
      status: effectiveStatus,
      isLoading: effectiveStatus === 'loading',
      error,
      errorKind,
      loadFeatureContext,
      clearFeatureContext,
      hasFeature,
      getFeature,
    }),
    [
      tenantScopedFeatureContext,
      featureGroups,
      features,
      roles,
      effectiveStatus,
      error,
      errorKind,
      loadFeatureContext,
      clearFeatureContext,
      hasFeature,
      getFeature,
    ],
  )

  return <FeatureContext.Provider value={value}>{children}</FeatureContext.Provider>
}

export { FeatureContext }
