import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import api from '../api/axios'
import { beginSession, endSessionGeneration, setInvalidSessionVerifier, clearInvalidSessionVerifier, startSessionVerification } from '../authSession'
import { isJwtExpiredOrMalformed } from '../utils/jwt'
import { mergeVerifiedAuthUser } from '../auth/platformAdminIdentity'

const AuthContext = createContext(null)
const TENANT_STORAGE_KEYS = [
  'tenantCode',
  'tenantName',
  'tenantShortName',
  'tenantLogo',
  'tenantId',
  'userTenantId',
  'tenantRoles',
  'defaultFeatureCode',
  'defaultPublicRoute',
  'defaultProtectedRoute',
  'isMainDomain',
  'featureContext',
  'tenantHomeLink',
]

const AUTH_STORAGE_KEYS = ['authJwt', 'authUser']

function readAuthFromStorage() {
  const token = localStorage.getItem('authJwt')
  const userRaw = localStorage.getItem('authUser')

  let user = null
  if (userRaw) {
    try {
      user = JSON.parse(userRaw)
    } catch {
      user = null
    }
  }

  if (!token || !user) {
    return { token: null, user: null }
  }

  return { token, user }
}

export function useAuth() {
  return useContext(AuthContext)
}

export default function AuthContextProvider({ children }) {
  const [authState, setAuthState] = useState(() => readAuthFromStorage())
  const [status, setStatus] = useState(() => {
    const initial = readAuthFromStorage()
    if (!initial.token || !initial.user) return 'unauthenticated'
    return 'checking'
  })
  const [sessionExpired, setSessionExpired] = useState(false)
  const [verifyError, setVerifyError] = useState('')
  const [tenantContext, setTenantContext] = useState(null)
  const verificationGeneration = useRef(0)

  const clearSessionStorage = useCallback(() => {
    AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key))
    TENANT_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key))
  }, [])

  const logout = useCallback((options = {}) => {
    endSessionGeneration()
    clearSessionStorage()
    setAuthState({ token: null, user: null })
    setStatus('unauthenticated')
    setVerifyError('')
    setTenantContext(null)
    setSessionExpired(Boolean(options?.sessionExpired))
  }, [clearSessionStorage])

  const verifySession = useCallback(async (options = {}) => {
    const token = String(localStorage.getItem('authJwt') || '').trim()
    const userRaw = localStorage.getItem('authUser')
    let user = null

    if (userRaw) {
      try {
        user = JSON.parse(userRaw)
      } catch {
        user = null
      }
    }

    if (!token || !user) {
      if (!options?.silent) {
        logout({ sessionExpired: Boolean(options?.sessionExpired) })
      }
      return false
    }

    if (isJwtExpiredOrMalformed(token)) {
      logout({ sessionExpired: true })
      return false
    }

    const generation = beginSession(token)
    verificationGeneration.current = generation
    setStatus('checking')
    setVerifyError('')

    const sharedVerification = startSessionVerification(token, async () => {
      try {
        const response = await api.get('/auth/my-tenant-context', {
          suppressSessionInvalidation: true,
        })

        if (verificationGeneration.current !== generation) return false
        if (String(localStorage.getItem('authJwt') || '').trim() !== token) return false

        const verifiedUser = mergeVerifiedAuthUser(user, response?.data?.user)

        localStorage.setItem('authUser', JSON.stringify(verifiedUser))
        setAuthState({ token, user: verifiedUser })
        setTenantContext(response?.data || null)
        setStatus('authenticated')
        setVerifyError('')
        setSessionExpired(false)
        return true
      } catch (error) {
        if (verificationGeneration.current !== generation) return false
        if (String(localStorage.getItem('authJwt') || '').trim() !== token) return false

        const statusCode = error?.response?.status
        if (statusCode === 401) {
          logout({ sessionExpired: true })
          return false
        }

        if (statusCode === 403) {
          setStatus('error')
          setVerifyError('Không thể xác minh phiên đăng nhập. Vui lòng kiểm tra quyền truy cập hoặc thử lại.')
          return false
        }

        setStatus('error')
        setVerifyError('Không thể xác minh phiên đăng nhập do lỗi kết nối hoặc hệ thống.')
        return false
      }
    })

    return sharedVerification || false
  }, [logout])

  const login = useCallback((jwt, user) => {
    if (!jwt || !user) return

    endSessionGeneration()
    TENANT_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key))
    localStorage.setItem('authJwt', jwt)
    localStorage.setItem('authUser', JSON.stringify(user))
    setAuthState({ token: jwt, user })
    setSessionExpired(false)
    setTenantContext(null)
    verificationGeneration.current += 1
    verifySession({ silent: true })
  }, [verifySession])

  useEffect(() => {
    setInvalidSessionVerifier(async ({ token, generation }) => {
      if (generation !== verificationGeneration.current) return false
      if (String(localStorage.getItem('authJwt') || '').trim() !== token) return false
      return verifySession({ sessionExpired: true })
    })

    const initial = readAuthFromStorage()
    if (initial.token && initial.user) {
      Promise.resolve().then(() => {
        verifySession()
      })
    }

    return () => {
      clearInvalidSessionVerifier()
    }
  }, [verifySession])

  const value = useMemo(
    () => ({
      user: authState.user,
      token: authState.token,
      status,
      isChecking: status === 'checking',
      isAuthenticated: status === 'authenticated',
      verifyError,
      sessionExpired,
      tenantContext,
      retryVerification: verifySession,
      login,
      logout,
    }),
    [authState, status, verifyError, sessionExpired, tenantContext, verifySession, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export { AuthContext }