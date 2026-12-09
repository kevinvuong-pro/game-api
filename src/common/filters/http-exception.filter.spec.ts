import { HttpStatus, ArgumentsHost, HttpException } from '@nestjs/common';

import { HttpExceptionFilter } from '@/common/filters/http-exception.filter';

function createHost(url = '/api/guest/init', method = 'POST') {
  const response = {
    json: jest.fn(),
    status: jest.fn().mockReturnThis(),
  };
  const request = { url, method };

  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as ArgumentsHost;

  return { host, request, response };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it('maps a string HttpException body', () => {
    const { host, response } = createHost();
    filter.catch(new HttpException('Bearer token required', HttpStatus.UNAUTHORIZED), host);

    expect(response.status).toHaveBeenCalledWith(401);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 401,
        path: '/api/guest/init',
        message: 'Bearer token required',
      }),
    );
  });

  it('maps an object HttpException body', () => {
    const { host, response } = createHost();
    filter.catch(
      new HttpException({ message: 'nope', statusCode: 403, error: 'Forbidden' }, 403),
      host,
    );

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'nope',
        statusCode: 403,
        error: 'Forbidden',
      }),
    );
  });

  it('treats array messages as validation errors', () => {
    const { host, response } = createHost();
    const details = [{ field: 'gameId', message: 'must be a valid enum' }];
    filter.catch(new HttpException({ message: details, error: 'Bad Request' }, 400), host);

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: details,
        error: 'Bad Request',
        message: 'Validation failed',
      }),
    );
  });

  it('exposes unexpected errors in non-production', () => {
    process.env.NODE_ENV = 'development';
    const { host, response } = createHost();
    const error = new Error('boom');
    filter.catch(error, host);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: 'Error',
        message: 'boom',
        stack: error.stack,
      }),
    );
  });

  it('hides unexpected error details in production', () => {
    process.env.NODE_ENV = 'production';
    const { host, response } = createHost();
    filter.catch(new Error('secret'), host);

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: 'Internal Server Error',
        message: 'Internal server error',
      }),
    );
    expect(response.json.mock.calls[0][0].stack).toBeUndefined();
  });

  it('handles non-error throwables', () => {
    process.env.NODE_ENV = 'production';
    const { host, response } = createHost('/api/health', 'GET');
    filter.catch('nope', host);

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 500,
        path: '/api/health',
      }),
    );
  });
});
