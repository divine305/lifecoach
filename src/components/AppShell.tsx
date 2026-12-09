import { useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell,
  Command,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  Download,
  CheckSquare,
  X,
} from 'lucide-react'
import { navigationGroups, utilityNavigation } from '../data/navigation'
import { useAuth } from '../contexts/useAuth'
import { supabase } from '../lib/supabase'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

let deferredInstallPrompt: InstallPromptEvent | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredInstallPrompt = event as InstallPromptEvent
    window.dispatchEvent(new Event('lifeos-install-prompt'))
  })
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null
    window.dispatchEvent(new Event('lifeos-app-installed'))
  })
}

type AppShellProps = {
  theme: 'dark' | 'light'
  onToggleTheme: () => Promise<string | null>
}

export function AppShell({ theme, onToggleTheme }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const [themeError, setThemeError] = useState<string | null>(null)
  const [unreadNotifications, setUnreadNotifications] = useState(0)
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(deferredInstallPrompt)
  const [installError, setInstallError] = useState<string | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const { profile, signOut, user } = useAuth()
  const studentName = profile?.full_name || user?.email?.split('@')[0] || 'Student'
  const initials = studentName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  const searchResults = useMemo(() => {
    const items = [...navigationGroups.flatMap((group) => group.items), ...utilityNavigation]
    const query = searchQuery.trim().toLowerCase()
    return query ? items.filter((item) => item.label.toLowerCase().includes(query)).slice(0, 5) : []
  }, [searchQuery])
  const pageTitle = location.pathname === '/dashboard'
    ? 'Dashboard'
    : location.pathname.split('/').pop()?.replaceAll('-', ' ') ?? 'Dashboard'

  useEffect(() => {
    const handleInstallPrompt = () => setInstallPrompt(deferredInstallPrompt)
    const handleInstalled = () => setInstallPrompt(null)
    window.addEventListener('lifeos-install-prompt', handleInstallPrompt)
    window.addEventListener('lifeos-app-installed', handleInstalled)
    return () => {
      window.removeEventListener('lifeos-install-prompt', handleInstallPrompt)
      window.removeEventListener('lifeos-app-installed', handleInstalled)
    }
  }, [])

  useEffect(() => {
    const client = supabase
    if (!user || !client) return

    let active = true
    const loadUnread = async () => {
      const { count, error } = await client
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .is('read_at', null)
      if (!error && active) setUnreadNotifications(count ?? 0)
    }
    void loadUnread()

    const channel = client.channel(`notifications-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, () => void loadUnread())
      .subscribe()

    return () => {
      active = false
      void client.removeChannel(channel)
    }
  }, [user])

  const closeSidebar = () => setSidebarOpen(false)
  const handleSignOut = async () => {
    setSignOutError(null)
    const error = await signOut()
    if (error) setSignOutError(error)
  }
  const handleToggleTheme = async () => {
    setThemeError(null)
    const error = await onToggleTheme()
    if (error) setThemeError(error)
  }
  const handleInstall = async () => {
    if (!installPrompt) return
    setInstallError(null)
    try {
      await installPrompt.prompt()
      const { outcome } = await installPrompt.userChoice
      deferredInstallPrompt = null
      setInstallPrompt(null)
      if (outcome === 'accepted') setInstallError(null)
    } catch (error: unknown) {
      setInstallError(error instanceof Error ? error.message : 'LifeOS could not be installed.')
    }
  }

  return (
    <div className={`app-shell ${theme === 'light' ? 'light-theme' : ''}`}>
      {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={closeSidebar} />}
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-row">
          <NavLink to="/" className="brand-lockup" aria-label="LifeOS home" onClick={closeSidebar}>
            <span className="brand-mark"><Command size={17} strokeWidth={2.6} /></span>
            <span>life<span className="brand-light">os</span></span>
          </NavLink>
          <button className="icon-button mobile-close" aria-label="Close menu" onClick={closeSidebar}><X size={18} /></button>
        </div>

        <div className="workspace-switcher">
          <span className="workspace-avatar">{initials.slice(0, 1)}</span>
          <span className="workspace-copy"><strong>{studentName}</strong><small>Student workspace</small></span>
        </div>

        <nav className="side-nav" aria-label="Main navigation">
          {navigationGroups.map((group) => (
            <div className="nav-group" key={group.title}>
              <p className="nav-group-label">{group.title}</p>
              {group.items.map(({ label, path, icon: Icon, badge }) => (
                <NavLink key={path} to={path} onClick={closeSidebar} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  <Icon size={17} strokeWidth={1.8} />
                  <span>{label}</span>
                  {badge && <span className="nav-badge">{badge}</span>}
                </NavLink>
              ))}
            </div>
          ))}
          <div className="nav-group nav-group-utility">
            <p className="nav-group-label">More</p>
            {utilityNavigation.map(({ label, path, icon: Icon }) => (
              <NavLink key={path} to={path} onClick={closeSidebar} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                <Icon size={17} strokeWidth={1.8} />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

        <div className="sidebar-bottom">
          <div className="coach-card">
            <div className="coach-sparkle"><Sparkles size={16} /></div>
            <strong>Make time to reflect</strong>
            <p>Write a private weekly review and decide what matters next.</p>
            <NavLink to="/review" onClick={closeSidebar}>Open weekly review <span>↗</span></NavLink>
          </div>
          <div className="profile-actions">
            <NavLink to="/settings" className="profile-button">
              <span className="profile-avatar">{initials || 'S'}</span>
              <span className="profile-copy"><strong>{studentName}</strong><small>{user?.email}</small></span>
            </NavLink>
            <button type="button" className="icon-button sign-out-button" aria-label="Sign out" title="Sign out" onClick={() => void handleSignOut()}><LogOut size={15} /></button>
          </div>
          {signOutError && <p className="sign-out-error" role="alert">{signOutError}</p>}
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-leading">
            <button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button>
            <div className="breadcrumbs"><span>Workspace</span><span className="breadcrumb-separator">/</span><strong>{pageTitle}</strong></div>
          </div>
          <div className="topbar-actions">
            {themeError && <span className="theme-save-error" role="alert">{themeError}</span>}
            {searchOpen ? (
              <div className="search-container">
                <label className="search-field">
                  <Search size={16} />
                  <input
                    autoFocus
                    aria-label="Search LifeOS"
                    placeholder="Search workspace..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && searchResults[0]) {
                        navigate(searchResults[0].path)
                        setSearchOpen(false)
                        setSearchQuery('')
                      }
                    }}
                  />
                  <button className="search-close" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchQuery('') }}><X size={15} /></button>
                </label>
                {searchQuery.trim() && <div className="search-results">
                  {searchResults.length ? searchResults.map(({ label, path, icon: Icon }) => (
                    <NavLink key={path} to={path} onClick={() => { setSearchOpen(false); setSearchQuery('') }} className="search-result">
                      <Icon size={15} /><span>{label}</span>
                    </NavLink>
                  )) : <span className="search-no-results">No matching pages</span>}
                </div>}
              </div>
            ) : (
              <button className="topbar-search icon-button" aria-label="Search" onClick={() => setSearchOpen(true)}><Search size={17} /><span>Search</span><kbd>⌘ K</kbd></button>
            )}
            <button className="icon-button theme-toggle" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => void handleToggleTheme()}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            {installPrompt && <button className="icon-button install-app-button" aria-label="Install LifeOS" title="Install LifeOS" onClick={() => void handleInstall()}><Download size={17} /></button>}
            <button className="icon-button notification-button" aria-label="View notifications" onClick={() => navigate('/notifications')}>
              <Bell size={17} />
              {unreadNotifications > 0 && <span className="notification-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}
            </button>
            <button className="topbar-create button button-primary" onClick={() => navigate('/planner')}><Plus size={16} /><span>Quick add</span></button>
          </div>
        </header>
        {installError && <p className="workspace-error" role="alert">{installError}</p>}
        <Outlet />
      </main>
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/dashboard" className={({ isActive }) => `mobile-bottom-link ${isActive ? 'active' : ''}`}>
          <LayoutDashboard size={19} />
          <span>Home</span>
        </NavLink>
        <NavLink to="/planner" className={({ isActive }) => `mobile-bottom-link ${isActive ? 'active' : ''}`}>
          <CheckSquare size={19} />
          <span>Tasks</span>
        </NavLink>
        <NavLink to="/ai-coach" className={({ isActive }) => `mobile-bottom-link mobile-coach-link ${isActive ? 'active' : ''}`}>
          <span className="mobile-coach-orb"><Sparkles size={19} /></span>
          <span>Coach</span>
        </NavLink>
        <NavLink to="/notifications" className={({ isActive }) => `mobile-bottom-link ${isActive ? 'active' : ''}`}>
          <Bell size={19} />
          <span>Alerts</span>
        </NavLink>
        <button type="button" className="mobile-bottom-link" onClick={() => setSearchOpen(true)}>
          <Search size={19} />
          <span>Search</span>
        </button>
      </nav>
    </div>
  )
}
