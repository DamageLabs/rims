import { describe, it, expect, vi, beforeEach } from 'vitest';
import { logout, getCurrentUser } from './authService';
import { STORAGE_KEYS, getFromStorage, removeFromStorage } from './storage';

vi.mock('./storage', () => ({
  STORAGE_KEYS: {
    CURRENT_USER: 'rims_current_user',
    AUTH_TOKEN: 'rims_auth_token',
  },
  saveToStorage: vi.fn(),
  getFromStorage: vi.fn(),
  removeFromStorage: vi.fn(),
}));

describe('authService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('logout', () => {
    it('removes current user from storage', () => {
      logout();

      expect(removeFromStorage).toHaveBeenCalledWith(STORAGE_KEYS.CURRENT_USER);
      expect(removeFromStorage).toHaveBeenCalledWith(STORAGE_KEYS.AUTH_TOKEN);
    });

    it('ends the server session when signed in', () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal('fetch', mockFetch);
      vi.mocked(getFromStorage).mockReturnValue('abc123');

      logout();

      expect(mockFetch).toHaveBeenCalledWith('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: 'Bearer abc123' },
      });
      vi.unstubAllGlobals();
    });
  });

  describe('getCurrentUser', () => {
    it('returns user from storage', () => {
      const storedUser = { id: 1, email: 'test@example.com', role: 'user' };
      vi.mocked(getFromStorage).mockReturnValue(storedUser);

      const result = getCurrentUser();

      expect(getFromStorage).toHaveBeenCalledWith(STORAGE_KEYS.CURRENT_USER);
      expect(result).toEqual(storedUser);
    });

    it('returns null when there is a stored user but no session token', () => {
      vi.mocked(getFromStorage).mockImplementation((key) =>
        key === STORAGE_KEYS.CURRENT_USER ? { id: 1, email: 'test@example.com', role: 'user' } : null
      );

      expect(getCurrentUser()).toBeNull();
    });

    it('returns null when no user in storage', () => {
      vi.mocked(getFromStorage).mockReturnValue(null);

      const result = getCurrentUser();

      expect(result).toBeNull();
    });
  });
});
