import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';
const DEVICE_STORAGE_KEY = 'kubepay_device_id';

/**
 * Returns a persistent browser device identifier sent on every request
 * so Tier-0/Tier-1 risk checks can distinguish known devices from unfamiliar logins.
 */
export function getOrCreateDeviceId() {
  try {
    let deviceId = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (!deviceId) {
      const randomPart =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      deviceId = `kp_web_${randomPart}`;
      localStorage.setItem(DEVICE_STORAGE_KEY, deviceId);
    }
    return deviceId;
  } catch {
    return 'UNKNOWN';
  }
}

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const deviceId = getOrCreateDeviceId();
  if (deviceId && deviceId !== 'UNKNOWN') {
    config.headers['x-device-id'] = deviceId;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const customError = {
      message: error.response?.data?.message || error.message || 'An unexpected network error occurred',
      status: error.response?.status,
      data: error.response?.data,
    };
    return Promise.reject(customError);
  }
);

export default api;
