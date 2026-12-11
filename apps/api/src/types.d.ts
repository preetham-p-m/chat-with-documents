import { UserDTO } from '@docchat/shared';

declare global {
  namespace Express {
    interface Request {
      user?: UserDTO;
      sessionId?: string;
    }
  }
}

export {};
