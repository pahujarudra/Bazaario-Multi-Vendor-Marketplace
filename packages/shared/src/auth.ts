import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { env } from './config';
import { ApiError } from './errors';

export type Role = 'customer' | 'vendor' | 'admin';

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function secret(): string {
  return env('JWT_SECRET', 'dev-only-jwt-secret-change-me');
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ role: user.role, name: user.name, email: user.email }, secret(), {
    subject: user.id,
    expiresIn: '7d',
    issuer: 'bazaario',
  });
}

export function readToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = readToken(req);
  if (token) {
    try {
      const payload = jwt.verify(token, secret(), { issuer: 'bazaario' }) as jwt.JwtPayload;
      if (payload.sub) {
        req.user = {
          id: payload.sub,
          role: payload.role as Role,
          name: String(payload.name ?? ''),
          email: String(payload.email ?? ''),
        };
      }
    } catch {
      // Ignore an invalid token on public routes.
    }
  }
  next();
}

export function requireAuth(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = readToken(req);
    if (!token) return next(new ApiError(401, 'Authentication required'));
    try {
      const payload = jwt.verify(token, secret(), { issuer: 'bazaario' }) as jwt.JwtPayload;
      if (!payload.sub) return next(new ApiError(401, 'Invalid token'));
      const user: AuthUser = {
        id: payload.sub,
        role: payload.role as Role,
        name: String(payload.name ?? ''),
        email: String(payload.email ?? ''),
      };
      if (roles.length > 0 && !roles.includes(user.role)) {
        return next(new ApiError(403, 'You do not have access to this resource'));
      }
      req.user = user;
      next();
    } catch {
      next(new ApiError(401, 'Invalid or expired token'));
    }
  };
}

export function internalOnly(req: Request, _res: Response, next: NextFunction): void {
  const key = req.headers['x-internal-key'];
  if (!key || key !== env('INTERNAL_API_KEY', 'dev-internal-key')) {
    return next(new ApiError(403, 'Internal endpoint'));
  }
  next();
}
