import {
  CDropdown,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
  CNav,
  CNavItem,
} from '@coreui/react'
import { useMemo, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { useFeature } from '../../contexts/FeatureContext'
import { useTenant } from '../../contexts/TenantContext'
import { normalizeInternalRedirect } from '../../utils/internalRedirect'
import { buildTenantUrl } from '../../utils/tenantRouting'

function isExternalUrl(path) {
  return /^https?:\/\//i.test(String(path || '').trim())
}

function normalizePathname(path) {
  const rawPath = String(path || '').trim()
  if (!rawPath) return '/'
  if (isExternalUrl(rawPath)) {
    try {
      return new URL(rawPath).pathname || '/'
    } catch {
      return rawPath
    }
  }
  return rawPath.startsWith('/') ? rawPath : `/${rawPath}`
}

function isPathActive(currentPathname, targetPath) {
  const current = normalizePathname(currentPathname)
  const target = normalizePathname(targetPath)
  if (target === '/') return current === '/'
  return current === target || current.startsWith(`${target}/`)
}

function hasActiveDescendant(item, currentPathname) {
  if (!item || typeof item !== 'object') return false
  if (item.path && !isExternalUrl(item.path) && isPathActive(currentPathname, item.path)) return true
  return Array.isArray(item.children) && item.children.some((child) => hasActiveDescendant(child, currentPathname))
}

function normalizeMenuEntry(item) {
  if (!item || typeof item !== 'object') return null
  const label = String(item.label || item.title || '').trim()
  const path = String(item.path || item.url || '').trim()
  const childrenSource = Array.isArray(item.children) ? item.children : []
  const children = childrenSource.map(normalizeMenuEntry).filter(Boolean)

  if (!label && !path && children.length === 0) return null
  return {
    label,
    path,
    children,
  }
}

function flattenDropdownItems(items, depth = 0) {
  return items.flatMap((item) => {
    const entry = { ...item, depth }
    if (Array.isArray(item.children) && item.children.length > 0) {
      return [entry, ...flattenDropdownItems(item.children, depth + 1)]
    }
    return [entry]
  })
}

function resolveMenuLinks(items, tenantCode, isMainDomain) {
  return items.map((item) => {
    const rawPath = String(item.path || '').trim()
    const isExternal = isExternalUrl(rawPath)
    return {
      ...item,
      to: rawPath
        ? (isExternal ? rawPath : buildTenantUrl(rawPath, { tenantCode, isMainDomain }) || rawPath)
        : '',
      isExternal,
      children: Array.isArray(item.children)
        ? resolveMenuLinks(item.children, tenantCode, isMainDomain)
        : [],
    }
  })
}

export function normalizeMenuItems(payload) {
  const source = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : Array.isArray(payload?.menuJournal)
        ? payload.menuJournal
        : []
  return source.map(normalizeMenuEntry).filter(Boolean)
}

function shouldShowHomeIcon(menuItems) {
  return !menuItems.some((item) => {
    const label = String(item.label || '').toLowerCase()
    const path = normalizePathname(item.path || '')
    return path === '/' || label === 'trang chủ' || label === 'home'
  })
}

function renderVerticalItem(item, keyPrefix, depth, expandedKeys, setExpandedKeys, locationPathname) {
  const itemKey = `${keyPrefix}:${item.label}:${item.path || 'group'}`
  const hasChildren = Array.isArray(item.children) && item.children.length > 0
  const isExpanded = expandedKeys[itemKey] === true
  const isActive = hasActiveDescendant(item, locationPathname)
  const paddingLeft = `${0.75 + depth * 0.9}rem`

  return (
    <li key={itemKey} className={`page-builder-menu-v-item${isActive ? ' active' : ''}`}>
      <div className='page-builder-menu-v-item-row' style={{ paddingLeft }}>
        {item.path ? (
          item.isExternal
            ? <a href={item.to} className='page-builder-menu-link' target='_blank' rel='noreferrer'>{item.label || item.to}</a>
            : <NavLink to={item.to} className={({ isActive: navActive }) => `page-builder-menu-link${navActive ? ' active' : ''}`}>{item.label || item.to}</NavLink>
        ) : <span className='page-builder-menu-link'>{item.label || 'Menu'}</span>}
        {hasChildren ? (
          <button
            type='button'
            className='page-builder-menu-sub-toggle'
            onClick={() => setExpandedKeys((current) => ({ ...current, [itemKey]: !isExpanded }))}
            aria-expanded={isExpanded}
          >
            ▾
          </button>
        ) : null}
      </div>
      {hasChildren && isExpanded ? (
        <ul className='page-builder-menu-v-list'>
          {item.children.map((child) => renderVerticalItem(child, itemKey, depth + 1, expandedKeys, setExpandedKeys, locationPathname))}
        </ul>
      ) : null}
    </li>
  )
}

export default function PageBuilderMenuModuleRenderer({
  menuItems = [],
  config = {},
  tenantContext = {},
  className = '',
}) {
  const auth = useAuth()
  const feature = useFeature()
  const tenant = useTenant()
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [expandedVertical, setExpandedVertical] = useState({})

  const tenantCode = String(tenantContext?.tenantCode || tenant?.currentTenant?.tenantCode || tenant?.resolvedTenant?.tenantCode || '').trim()
  const isMainDomain = typeof tenantContext?.isMainDomain === 'boolean' ? tenantContext.isMainDomain : Boolean(tenant?.isMainDomain)

  const layout = String(config?.layout || 'horizontal').toLowerCase() === 'vertical' ? 'vertical' : 'horizontal'
  const align = ['left', 'center', 'right'].includes(String(config?.align || '').toLowerCase()) ? String(config.align).toLowerCase() : 'left'
  const maxWidth = String(config?.maxWidth || '1280px').trim() || '1280px'
  const itemHeight = String(config?.itemHeight || '48px').trim() || '48px'
  const itemSpacing = String(config?.itemSpacing || '16px').trim() || '16px'
  const fontSize = String(config?.fontSize || '14px').trim() || '14px'
  const fontWeight = String(config?.fontWeight || '600').trim() || '600'

  const showHomeIcon = config?.showHomeIcon === true
  const showAccount = config?.showAccount === true
  const sticky = config?.sticky === true
  const isAuthenticated = Boolean(auth?.isAuthenticated)

  const homePath = buildTenantUrl('/', { tenantCode, isMainDomain }) || '/'
  const loginPath = useMemo(() => {
    const nextPath = buildTenantUrl('/login', { tenantCode, isMainDomain }) || '/login'
    const redirectPath = normalizeInternalRedirect(`${location.pathname}${location.search || ''}${location.hash || ''}`)
    if (!redirectPath) return nextPath
    const nextUrl = new URL(nextPath, 'http://localhost')
    nextUrl.searchParams.set('redirect', redirectPath)
    return `${nextUrl.pathname}${nextUrl.search}`
  }, [isMainDomain, location.hash, location.pathname, location.search, tenantCode])

  const accountUserName = useMemo(() => {
    const fullName = String(auth?.user?.fullName || '').trim()
    const username = String(auth?.user?.username || '').trim()
    const email = String(auth?.user?.email || '').trim()
    return fullName || username || email || 'Người dùng'
  }, [auth?.user?.email, auth?.user?.fullName, auth?.user?.username])

  const accountMenuItems = useMemo(() => {
    if (!isAuthenticated) return []
    const items = []
    const personalPath = tenant?.resolveProtectedRoutePath?.({ tenantCode, isMainDomain, forceTenantPath: true })
      || buildTenantUrl('/dashboard', { tenantCode, isMainDomain: true }) || '/dashboard'
    items.push({ label: 'Không gian của tôi', to: personalPath })
    items.push({ label: 'Community', to: buildTenantUrl('/community', { tenantCode, isMainDomain }) || '/community' })
    if (tenantCode) {
      items.push({ label: 'Hồ sơ thể thao', to: buildTenantUrl('/sports/me', { tenantCode, isMainDomain }) || '/sports/me' })
    }
    if (feature?.hasFeature?.('game.center.view')) {
      items.push({ label: 'Game Center', to: buildTenantUrl('/game-center', { tenantCode, isMainDomain }) || '/game-center' })
    }
    return items
  }, [feature, isAuthenticated, isMainDomain, tenant, tenantCode])

  const normalizedItems = useMemo(() => normalizeMenuItems(menuItems), [menuItems])
  const resolvedItems = useMemo(() => resolveMenuLinks(normalizedItems, tenantCode, isMainDomain), [isMainDomain, normalizedItems, tenantCode])
  const flattenedDropdownItemsByLabel = useMemo(
    () => Object.fromEntries(resolvedItems.map((item) => [item.label, flattenDropdownItems(item.children || [])])),
    [resolvedItems],
  )

  const styleVars = {
    '--pb-menu-bg': String(config?.backgroundColor || '#16458b'),
    '--pb-menu-text': String(config?.textColor || '#ffffff'),
    '--pb-menu-hover-bg': String(config?.hoverBackgroundColor || '#2563eb'),
    '--pb-menu-hover-text': String(config?.hoverTextColor || '#ffffff'),
    '--pb-menu-submenu-bg': String(config?.submenuBackgroundColor || '#ffffff'),
    '--pb-menu-submenu-text': String(config?.submenuTextColor || '#16458b'),
    '--pb-menu-font-size': fontSize,
    '--pb-menu-font-weight': fontWeight,
    '--pb-menu-item-height': itemHeight,
    '--pb-menu-item-spacing': itemSpacing,
  }

  const wrapperClassNames = [
    'page-builder-menu-wrapper',
    `layout-${layout}`,
    `align-${align}`,
    sticky ? 'is-sticky' : '',
    mobileOpen ? 'mobile-open' : '',
    className || '',
  ].filter(Boolean).join(' ')

  const normalizedMaxWidth = maxWidth.toLowerCase() === 'full' ? '100%' : maxWidth

  return (
    <nav className={wrapperClassNames} style={styleVars}>
      <div className='page-builder-menu-inner' style={{ maxWidth: normalizedMaxWidth }}>
        <div className='page-builder-menu-mobile-bar'>
          <button
            type='button'
            className='page-builder-menu-mobile-toggle'
            onClick={() => setMobileOpen((current) => !current)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Đóng menu' : 'Mở menu'}
          >
            ☰
          </button>
        </div>

        {layout === 'horizontal' ? (
          <CNav className='page-builder-menu-nav page-builder-menu-h-nav'>
            {showHomeIcon && shouldShowHomeIcon(normalizedItems) ? (
              <CNavItem>
                <NavLink to={homePath} end className={({ isActive }) => `page-builder-menu-link page-builder-menu-home-link${isActive ? ' active' : ''}`}>⌂</NavLink>
              </CNavItem>
            ) : null}

            {resolvedItems.map((item) => {
              const itemKey = `${item.label}:${item.path || 'group'}`
              if (item.children?.length) {
                const isActive = hasActiveDescendant(item, location.pathname)
                return (
                  <CDropdown key={itemKey} variant='nav-item' className='page-builder-menu-dropdown'>
                    {item.path ? (
                      <div className={`page-builder-menu-dropdown-trigger${isActive ? ' active' : ''}`}>
                        {item.isExternal
                          ? <a href={item.to} className='page-builder-menu-link' target='_blank' rel='noreferrer'>{item.label}</a>
                          : <NavLink to={item.to} className={({ isActive: navActive }) => `page-builder-menu-link${navActive ? ' active' : ''}`}>{item.label}</NavLink>}
                        <CDropdownToggle caret color='ghost' className='page-builder-menu-toggle-btn' />
                      </div>
                    ) : (
                      <CDropdownToggle caret color='ghost' className='page-builder-menu-link'>
                        {item.label}
                      </CDropdownToggle>
                    )}
                    <CDropdownMenu className='page-builder-menu-dropdown-menu'>
                      {flattenedDropdownItemsByLabel[item.label]?.map((dropdownItem, index) => {
                        const hasChildren = Array.isArray(dropdownItem.children) && dropdownItem.children.length > 0
                        if (hasChildren && !dropdownItem.path) {
                          return (
                            <div
                              key={`${dropdownItem.label}:${index}`}
                              className='page-builder-menu-dropdown-label'
                              style={{ paddingLeft: `${0.75 + dropdownItem.depth * 0.85}rem` }}
                            >
                              {dropdownItem.label}
                            </div>
                          )
                        }
                        if (!dropdownItem.path) return null
                        const dropdownPaddingLeft = `${0.75 + dropdownItem.depth * 0.85}rem`
                        return dropdownItem.isExternal ? (
                          <CDropdownItem
                            key={`${dropdownItem.label}:${dropdownItem.path}:${index}`}
                            href={dropdownItem.to}
                            target='_blank'
                            rel='noreferrer'
                            style={{ paddingLeft: dropdownPaddingLeft }}
                          >
                            {dropdownItem.label}
                          </CDropdownItem>
                        ) : (
                          <NavLink
                            key={`${dropdownItem.label}:${dropdownItem.path}:${index}`}
                            to={dropdownItem.to}
                            end={normalizePathname(dropdownItem.path) === '/'}
                            className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}
                            style={{ paddingLeft: dropdownPaddingLeft }}
                          >
                            {dropdownItem.label}
                          </NavLink>
                        )
                      })}
                    </CDropdownMenu>
                  </CDropdown>
                )
              }
              return (
                <CNavItem key={itemKey}>
                  {item.isExternal
                    ? <a href={item.to} className='page-builder-menu-link' target='_blank' rel='noreferrer'>{item.label}</a>
                    : <NavLink to={item.to} className={({ isActive }) => `page-builder-menu-link${isActive ? ' active' : ''}`}>{item.label}</NavLink>}
                </CNavItem>
              )
            })}
          </CNav>
        ) : (
          <ul className='page-builder-menu-v-list'>
            {showHomeIcon && shouldShowHomeIcon(normalizedItems) ? (
              <li className='page-builder-menu-v-item'>
                <div className='page-builder-menu-v-item-row'>
                  <NavLink to={homePath} end className='page-builder-menu-link page-builder-menu-home-link'>⌂ Trang chủ</NavLink>
                </div>
              </li>
            ) : null}
            {resolvedItems.map((item) => renderVerticalItem(item, 'v', 0, expandedVertical, setExpandedVertical, location.pathname))}
          </ul>
        )}

        {showAccount ? (
          <div className='page-builder-menu-account'>
            {!isAuthenticated ? (
              <button type='button' className='page-builder-menu-account-btn' onClick={() => navigate(loginPath)}>
                Đăng nhập
              </button>
            ) : (
              <CDropdown alignment='end' variant='nav-item' className='page-builder-menu-account-dropdown'>
                <CDropdownToggle className='page-builder-menu-account-btn' color='ghost'>
                  {accountUserName}
                </CDropdownToggle>
                <CDropdownMenu className='page-builder-menu-account-menu'>
                  {accountMenuItems.map((item) => (
                    <NavLink key={item.label} to={item.to} className='dropdown-item'>{item.label}</NavLink>
                  ))}
                  <button type='button' className='dropdown-item' onClick={() => auth?.logout?.()}>Đăng xuất</button>
                </CDropdownMenu>
              </CDropdown>
            )}
          </div>
        ) : null}
      </div>
    </nav>
  )
}
