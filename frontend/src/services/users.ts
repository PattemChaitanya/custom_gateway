import api from "./api";

export interface User {
  id: number;
  email: string;
  is_active: boolean;
  is_superuser: boolean;
  roles?: string;
  /** Created the account; can't be removed, demoted or deleted. */
  is_root?: boolean;
  created_at?: string;
}

export interface UserWithRoles {
  id: number;
  email: string;
  is_active: boolean;
  is_superuser: boolean;
  account_id?: number | null;
  legacy_roles?: string;
  roles: string[];
  permissions: string[];
  is_root?: boolean;
  created_at?: string;
}

export interface UserUpdate {
  email?: string;
  is_active?: boolean;
  is_superuser?: boolean;
}

const userService = {
  /**
   * Get list of all users
   */
  async listUsers(): Promise<User[]> {
    const response = await api.get("/user/");
    return response.data;
  },

  /**
   * Get detailed user information including roles and permissions
   */
  async getUser(userId: number): Promise<UserWithRoles> {
    const response = await api.get(`/user/${userId}`);
    return response.data;
  },

  /**
   * Get current user's information from /auth/me endpoint.
   * Returns comprehensive user data including roles and permissions.
   * Note: This calls the auth endpoint, not a user endpoint.
   */
  async getCurrentUser(): Promise<UserWithRoles> {
    const response = await api.get("/auth/me");
    return response.data;
  },

  /**
   * Update user information
   */
  async updateUser(userId: number, data: UserUpdate): Promise<User> {
    const response = await api.put(`/user/${userId}`, data);
    return response.data;
  },

  /**
   * Delete a user
   */
  async deleteUser(userId: number): Promise<{ message: string }> {
    const response = await api.delete(`/user/${userId}`);
    return response.data;
  },

  /**
   * Create a new user
   */
  async createUser(data: {
    email: string;
    password: string;
    is_active?: boolean;
    is_superuser?: boolean;
  }): Promise<User> {
    const response = await api.post(`/user/`, data);
    return response.data;
  },
};

export default userService;
