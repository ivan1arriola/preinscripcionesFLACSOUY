export interface AdminAllowedEmailRecord {
  email: string;
  addedBy: string;
  addedAt: Date;
}

export interface AdminAllowedEmailRepository {
  list(): Promise<AdminAllowedEmailRecord[]>;
  has(email: string): Promise<boolean>;
  add(email: string, addedBy: string): Promise<AdminAllowedEmailRecord>;
  removeAndRevokeSessions(email: string): Promise<{ removed: boolean; revokedSessions: number }>;
}
