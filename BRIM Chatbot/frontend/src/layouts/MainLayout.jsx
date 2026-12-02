import React from 'react';
import { Outlet } from 'react-router-dom';
import { TopNav } from '../components/TopNav';
import { Toast } from '../components/Toast';

/**
 * Horizontal shell: one persistent top bar, one centred content column.
 *
 * Pages keep their own markup and behaviour; `.shell` supplies the margins so every page lines up
 * on the same measure instead of each one setting its own padding.
 */
export const MainLayout = () => (
  <div className="app">
    <TopNav />
    <div className="layout">
      <main className="main">
        <div className="shell">
          <Outlet />
        </div>
      </main>
    </div>
    <Toast />
  </div>
);
