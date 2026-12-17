import React, { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

/**
 * Horizontal navigation, in place of the old fixed sidebar.
 *
 * The links are the same destinations; only the shape changed. Collapsed into a drawer below
 * 900px so the workspace stays reachable on a phone.
 */
export const TopNav = () => {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(() => window.innerWidth <= 960);

  // The toggle is rendered only when it can do something. Hiding it with CSS left a dead "Menu"
  // control in the DOM beside the visible links at desktop widths.
  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth <= 960);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const links = [
    { to: '/dashboard', label: 'Dashboard' },
    { to: '/bots', label: 'Bots' },
    { to: '/leads', label: 'Leads' },
    { to: '/reports', label: 'Reports' },
    { to: '/history', label: 'History' },
    { to: '/analytics', label: 'Analytics' },
    { to: '/pricing', label: 'Pricing' },
  ];

  if (user?.role === 'ADMIN') {
    links.push({ to: '/admin', label: 'Admin' });
  }

  const handleLogout = () => {
    logout();
    showToast('Logged out successfully');
    navigate('/login');
  };

  return (
    <header className="topnav">
      <div className="topnav-inner">
        <NavLink to="/dashboard" className="brand" onClick={() => setOpen(false)}>
          BRIM <em>AI</em>
        </NavLink>

        <nav className={`topnav-links ${open ? 'open' : ''}`}>
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) => (isActive ? 'active' : '')}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="topnav-user">
          <span className="who">{user?.name || user?.email || 'Account'}</span>
          <button type="button" onClick={handleLogout}>
            Log out
          </button>
        </div>

        {isNarrow && (
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={open}
            aria-label="Toggle navigation"
            onClick={() => setOpen((prev) => !prev)}
          >
            Menu
          </button>
        )}
      </div>
    </header>
  );
};
