import { msg } from './messages.js';

/**
 * Lỗi nghiệp vụ thống nhất (phương án mục 7):
 * 400 (Zod), 401, 403 (sai vai trò), 404 (ngoài phạm vi), 409 (INVALID_TRANSITION, CONFLICT),
 * 422 (vi phạm quy tắc, kèm msgCode), 504 (hệ thống ngoài treo).
 */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public msgCode?: string,
    public details?: unknown,
  ) {
    super(message);
  }
  toJSON() {
    return { error: this.code, msgCode: this.msgCode, message: this.message, details: this.details };
  }
}

export const rule = (msgCode: string, params?: Record<string, string | number>, details?: unknown) =>
  new AppError(422, 'RULE_VIOLATION', msg(msgCode, params), msgCode, details);
export const forbidden = (message = 'Vai trò của bạn không được thực hiện thao tác này.', msgCode?: string) =>
  new AppError(403, 'FORBIDDEN', message, msgCode);
export const notFound = (what = 'Không tìm thấy dữ liệu.') => new AppError(404, 'NOT_FOUND', what);
export const invalidTransition = (message = 'Thao tác không hợp lệ ở trạng thái hiện tại.') =>
  new AppError(409, 'INVALID_TRANSITION', message);
export const conflict = (message = 'Dữ liệu đã thay đổi bởi người khác. Tải lại rồi thử lại.') =>
  new AppError(409, 'CONFLICT', message);
export const badRequest = (message: string, details?: unknown) => new AppError(400, 'BAD_REQUEST', message, undefined, details);
export const gatewayTimeout = (system: string) => new AppError(504, 'UPSTREAM_TIMEOUT', msg('MSG-C01', { system }), 'MSG-C01');
