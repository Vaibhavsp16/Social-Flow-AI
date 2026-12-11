import axios from 'axios';

// Single source of truth for the API origin. Vite inlines this at build time, so a production
// build must define VITE_API_BASE_URL or every request falls back to localhost.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api').replace(/\/$/, '');

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  // Uploads and website ingestion run extraction, chunking and embedding server-side,
  // which can legitimately take longer than a plain JSON request.
  timeout: 60000,
});

// Request interceptor to attach JWT token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('brim_auth_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Pages that must survive an expired token. A public chatbot page has no account to protect, and
// bouncing it to /login because a leftover token from a previous session had expired meant the
// shared link appeared to be broken on first visit and worked on reload.
const PUBLIC_PATHS = ['/p/', '/login', '/signup'];

// Under hash routing the route lives in the fragment, so the pathname is only the base directory.
function currentRoute() {
  const { pathname, hash } = window.location;
  if (import.meta.env.VITE_ROUTER_MODE !== 'hash') return pathname;
  return hash.replace(/^#/, '') || '/';
}

function isPublicPath(route) {
  return PUBLIC_PATHS.some((prefix) => route.startsWith(prefix));
}

// Deep links must keep the subdirectory the app is served from, e.g. /brim-tech/vaibhav/.
export function appUrl(path) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  if (import.meta.env.VITE_ROUTER_MODE === 'hash') return `${base}/#${path}`;
  return `${base}${path}`;
}

// Response interceptor to format errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Clear the dead token everywhere, but only navigate away from pages that require it.
      localStorage.removeItem('brim_auth_token');
      localStorage.removeItem('brim_auth_user');
      if (!isPublicPath(currentRoute())) {
        window.location.href = appUrl('/login');
      }
    }
    
    // Normalize error message
    let message = 'An unexpected error occurred. Please try again.';
    if (error.response?.data?.detail) {
      if (typeof error.response.data.detail === 'string') {
        message = error.response.data.detail;
      } else if (Array.isArray(error.response.data.detail)) {
        message = error.response.data.detail.map((d) => d.msg || d.message || JSON.stringify(d)).join(', ');
      }
    } else if (error.message) {
      message = error.message;
    }
    
    error.userMessage = message;
    return Promise.reject(error);
  }
);

export default api;
