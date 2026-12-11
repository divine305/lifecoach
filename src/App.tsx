import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Command } from 'lucide-react'
import { AppShell } from './components/AppShell'
import { useAuth } from './contexts/useAuth'
import './App.css'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

const Dashboard = lazy(() => import('./pages/Dashboard').then((module) => ({ default: module.Dashboard })))
const Landing = lazy(() => import('./pages/Landing').then((module) => ({ default: module.Landing })))
const ModulePage = lazy(() => import('./pages/ModulePage').then((module) => ({ default: module.ModulePage })))
const LoginPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.LoginPage })))
const RegisterPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.RegisterPage })))
const ForgotPasswordPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.ForgotPasswordPage })))
const ResetPasswordPage = lazy(() => import('./pages/AuthPages').then((module) => ({ default: module.ResetPasswordPage })))
const OnboardingPage = lazy(() => import('./pages/Onboarding').then((module) => ({ default: module.Onboarding })))

function getInitialTheme(): 'dark' | 'light' {
  return localStorage.getItem('lifeos-theme') === 'light' ? 'light' : 'dark'
}

function LoadingPage() {
  return (
    <main className="page-loading" role="status" aria-label="Preparing your LifeOS workspace">
      <div className="page-loading-emblem" aria-hidden="true">
        <span className="page-loading-ring page-loading-ring-outer" />
        <span className="page-loading-ring page-loading-ring-inner" />
        <span className="brand-mark page-loading-mark"><Command size={24} strokeWidth={2.3} /></span>
      </div>
      <span className="page-loading-wordmark">life<span className="brand-light">os</span></span>
      <p className="page-loading-caption">Preparing your workspace…</p>
    </main>
  )
}

function AuthProblem({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="auth-page">
      <section className="auth-card auth-problem">
        <span className="section-kicker">SIGN-IN CHECK</span>
        <h1>We couldn't verify your session.</h1>
        <p role="alert">{message}</p>
        <button className="button button-primary auth-submit" onClick={onRetry}>Try again</button>
      </section>
    </main>
  )
}

function RequireAuth() {
  const { isConfigured, isLoading, user, profile, authError, profileError } = useAuth()
  const location = useLocation()

  if (!isConfigured) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (isLoading) return <LoadingPage />
  if (authError) return <AuthProblem message={authError} onRetry={() => window.location.reload()} />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (profileError) return <AuthProblem message={profileError} onRetry={() => window.location.reload()} />

  const onboardingComplete = Boolean(profile?.onboarding_completed_at)
  if (!onboardingComplete && location.pathname !== '/onboarding') return <Navigate to="/onboarding" replace />
  if (onboardingComplete && location.pathname === '/onboarding') return <Navigate to="/dashboard" replace />
  return <Outlet />
}

function App() {
  const [initialTheme] = useState(getInitialTheme)
  const [themeOverride, setThemeOverride] = useState<{ userId: string | null; theme: 'dark' | 'light' } | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [installInstructions, setInstallInstructions] = useState<string | null>(null)
  const [installDismissed, setInstallDismissed] = useState(() => sessionStorage.getItem('lifeos-install-dismissed') === 'true')
  const { preferences, updateThemePreference, user } = useAuth()
  const theme = themeOverride?.userId === (user?.id ?? null)
    ? themeOverride.theme
    : preferences?.theme ?? initialTheme

  const setAppTheme = (next: 'dark' | 'light') => {
    localStorage.setItem('lifeos-theme', next)
    setThemeOverride({ userId: user?.id ?? null, theme: next })
  }

  const toggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setAppTheme(next)
    return user ? updateThemePreference(next) : null
  }
  
  useEffect(() => {
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || ('standalone' in navigator && (navigator as Navigator & { standalone?: boolean }).standalone === true)
    if (!standalone && !installDismissed) {
      const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        setInstallInstructions('Use Safari Share > Add to Home Screen.')
      } else if (mobile) {
        setInstallInstructions('Use Chrome menu > Add to Home screen.')
      }
    }
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
  }, [installDismissed])

  const dismissInstall = () => {
    sessionStorage.setItem('lifeos-install-dismissed', 'true')
    setInstallDismissed(true)
  }

  const installApp = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  return (
    <>
      <Suspense fallback={<LoadingPage />}>
        <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route element={<RequireAuth />}>
          <Route path="onboarding" element={<OnboardingPage onThemeChange={setAppTheme} />} />
          <Route element={<AppShell theme={theme} onToggleTheme={toggleTheme} />}>
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="*" element={<ModulePage onThemeChange={setAppTheme} />} />
          </Route>
        </Route>
        </Routes>
      </Suspense>
      {(installPrompt || installInstructions) && !installDismissed && (
        <aside className="install-banner" role="dialog" aria-label="Install LifeOS">
          <span className="brand-mark"><Command size={18} /></span>
          <div>
            <strong>Keep LifeOS close</strong>
            <small>{installPrompt ? 'Install for a faster, app-like experience.' : installInstructions}</small>
          </div>
          <button className="install-banner-dismiss" type="button" onClick={dismissInstall} aria-label="Dismiss install prompt">×</button>
          <button className="install-banner-action" type="button" onClick={installPrompt ? installApp : dismissInstall}>
            {installPrompt ? 'Install' : 'Got it'}
          </button>
        </aside>
      )}
    </>
  )
}

export default App
