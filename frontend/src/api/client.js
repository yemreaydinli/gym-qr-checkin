import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const AUTH_SKIP_REFRESH_PATHS = [
  '/auth/owner/login',
  '/auth/owner/register',
  '/auth/member/login',
  '/auth/refresh',
  '/members/register',
];

function safeJsonParse(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// İki ayrı oturum vardır: salon sahibi (owner) ve üye (member).
// Token'lar ayrı localStorage anahtarlarında tutulur, böylece aynı cihazda
// bir salon sahibi ve bir üye hesabı karışmadan bir arada bulunabilir (test için pratik).
function getStoredTokens(role) {
  return safeJsonParse(localStorage.getItem(`qrgym_${role}_tokens`));
}

function storeTokens(role, tokens) {
  localStorage.setItem(`qrgym_${role}_tokens`, JSON.stringify(tokens));
}

function clearTokens(role) {
  localStorage.removeItem(`qrgym_${role}_tokens`);
}

function getRememberedGymId() {
  return localStorage.getItem('qrgym_last_gym_id') || '';
}

function setRememberedGymId(gymId) {
  if (gymId) {
    localStorage.setItem('qrgym_last_gym_id', gymId);
  }
}

function createApiClient(role) {
  const instance = axios.create({ baseURL: `${API_URL}/api` });

  instance.interceptors.request.use((config) => {
    const tokens = getStoredTokens(role);
    if (tokens?.accessToken) {
      config.headers.Authorization = `Bearer ${tokens.accessToken}`;
    }
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error) => {
      const original = error.config || {};
      const reqUrl = original.url || '';
      const shouldSkipRefresh = AUTH_SKIP_REFRESH_PATHS.some((p) => reqUrl.includes(p));

      if (error.response?.status === 401 && !original._retry && !shouldSkipRefresh) {
        original._retry = true;
        const tokens = getStoredTokens(role);
        if (tokens?.refreshToken) {
          try {
            const { data } = await axios.post(`${API_URL}/api/auth/refresh`, {
              refreshToken: tokens.refreshToken,
            });
            const updatedTokens = { ...tokens, accessToken: data.accessToken };
            storeTokens(role, updatedTokens);
            window.dispatchEvent(new CustomEvent('qrgym-token-refreshed', { detail: { role, tokens: updatedTokens } }));
            original.headers.Authorization = `Bearer ${data.accessToken}`;
            return instance(original);
          } catch (refreshErr) {
            clearTokens(role);
            window.dispatchEvent(new CustomEvent('qrgym-auth-expired', { detail: { role } }));
          }
        } else {
          clearTokens(role);
          window.dispatchEvent(new CustomEvent('qrgym-auth-expired', { detail: { role } }));
        }
      }
      return Promise.reject(error);
    }
  );

  return instance;
}

export const ownerApi = createApiClient('owner');
export const memberApi = createApiClient('member');

export {
  getStoredTokens,
  storeTokens,
  clearTokens,
  getRememberedGymId,
  setRememberedGymId,
  safeJsonParse,
  API_URL,
};
