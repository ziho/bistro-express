import { useQueryClient } from '@tanstack/react-query';
import { CalendarHeart, Ellipsis, History, LogOut, Settings2, Sprout, WifiOff } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useSession } from '../api/queries';
import { clearAllLocalData } from '../lib/drafts';
import { pantryStore } from '../lib/pantryStore';
import { useOnline } from '../lib/hooks';
import { useToast } from './Toast';
import { MotionOutlet } from './MotionOutlet';

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 40 40" aria-hidden="true" className="logo-mark">
        <circle cx="20" cy="20" r="17" fill="var(--paper)" stroke="var(--ink)" strokeWidth="2.5" />
        <circle cx="20" cy="20" r="10" fill="var(--tomato)" />
        <path d="M16 11c2 2 6 2 8 0" stroke="var(--leaf)" strokeWidth="3" strokeLinecap="round" fill="none" />
      </svg>
      <span className="logo-text">Bistro Express</span>
    </span>
  );
}

export function OfflineBanner() {
  const online = useOnline();
  const { pathname } = useLocation();
  if (online) return null;
  return (
    <div className="offline-banner" role="status">
      <WifiOff aria-hidden="true" />
      <span>{pathname.includes('/journal')
        ? '当前处于离线状态。此页不保存离线草稿，请联网后再试。'
        : '当前处于离线状态。草稿保存在此设备，恢复网络后可提交。'}</span>
    </div>
  );
}

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  return async () => {
    try {
      await api('POST', '/auth/logout');
    } catch {
      toast('网络异常，本机数据已清除，服务器会话将在到期后失效', 'error');
    }
    clearAllLocalData();
    // The remembered ingredients were wiped with the other local keys; drop the in-memory copy too.
    pantryStore().reset();
    queryClient.clear();
    navigate('/gate', { replace: true });
  };
}

export function AppShell() {
  const session = useSession();
  const logout = useLogout();
  const { pathname } = useLocation();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const isInternal = session.data?.listener === 'admin';
  const activeTab = pathname === '/history' ? 'history' : pathname === '/journal' ? 'journal' : 'home';

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menuRef.current?.open && event.target instanceof Node && !menuRef.current.contains(event.target)) {
        menuRef.current.open = false;
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !menuRef.current?.open) return;
      menuRef.current.open = false;
      menuRef.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  return (
    <div className="app guest-shell">
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <header className="topbar">
        <NavLink to="/" className="brand" aria-label="Bistro Express 首页">
          <Logo />
        </NavLink>
        <nav className="topnav" aria-label="主导航">
          <NavLink to="/" end className="topnav-link">
            <CalendarHeart aria-hidden="true" />
            <span>安排</span>
          </NavLink>
          <NavLink to="/history" className="topnav-link">
            <History aria-hidden="true" />
            <span>历史</span>
          </NavLink>
          <NavLink to="/journal" className="topnav-link">
            <Sprout aria-hidden="true" />
            <span>啊绿面壁</span>
          </NavLink>
          {isInternal && (
            <NavLink to="/admin" className="topnav-link">
              <Settings2 aria-hidden="true" />
              <span>后台</span>
            </NavLink>
          )}
          {!isInternal && (
            <button type="button" className="topnav-link" onClick={() => void logout()}>
              <LogOut aria-hidden="true" />
              <span>退出</span>
            </button>
          )}
        </nav>
        <details className="mobile-menu" ref={menuRef} key={pathname}>
          <summary className="mobile-menu-trigger" aria-label="更多操作">
            <Ellipsis aria-hidden="true" />
          </summary>
          <div className="mobile-menu-panel">
            {isInternal ? (
              <NavLink to="/admin">
                <Settings2 aria-hidden="true" />
                后台
              </NavLink>
            ) : (
              <button type="button" onClick={() => void logout()}>
                <LogOut aria-hidden="true" />
                退出
              </button>
            )}
          </div>
        </details>
      </header>
      <OfflineBanner />
      <main id="main" className="main">
        <MotionOutlet />
      </main>
      <nav className="guest-tabbar" aria-label="前台主导航">
        <Link to="/" className={activeTab === 'home' ? 'active' : undefined} aria-current={activeTab === 'home' ? 'page' : undefined}>
          <CalendarHeart aria-hidden="true" />
          <span>安排</span>
        </Link>
        <Link to="/history" className={activeTab === 'history' ? 'active' : undefined} aria-current={activeTab === 'history' ? 'page' : undefined}>
          <History aria-hidden="true" />
          <span>历史</span>
        </Link>
        <Link to="/journal" className={activeTab === 'journal' ? 'active' : undefined} aria-current={activeTab === 'journal' ? 'page' : undefined} aria-label="啊绿面壁">
          <Sprout aria-hidden="true" />
          <span>面壁</span>
        </Link>
      </nav>
    </div>
  );
}
