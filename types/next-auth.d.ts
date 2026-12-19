import type { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface User {
    role?: string;
    phone?: string | null;
  }

  interface Session {
    user: {
      id: string;
      role: string;
      revenueSessionId?: string;
      phone?: string | null;
    } & DefaultSession['user'];
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    revenueSessionId?: string;
    id?: string;
    role?: string;
    phone?: string | null;
  }
}
