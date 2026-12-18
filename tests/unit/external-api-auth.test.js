import { describe, expect, it } from 'vitest';
import { authenticateExternalApiRequest } from '../../functions/modules/external-api-auth.js';

const authenticate = (externalApi, authorization) =>
    authenticateExternalApiRequest(
        new Request('https://example.com/api/ext/v1/subscriptions', {
            headers: authorization === undefined ? {} : { Authorization: authorization },
        }),
        {},
        { get: async () => ({ externalApi }) }
    );

const withToken = (token) => ({ enabled: true, tokens: [{ name: 'default', token }] });

// 默认 token 是空字符串：管理员开启外部 API 却没填 token 时，不能变成「谁都能调」。
describe('外部 API 鉴权', () => {
    it('未配置 token 时拒绝空 Bearer，而不是空串对空串通过', async () => {
        for (const authorization of ['Bearer  ', 'Bearer ', 'Bearer']) {
            const result = await authenticate(withToken(''), authorization);
            expect(result.ok, JSON.stringify(authorization)).toBe(false);
            expect(result.response.status).toBe(401);
            await result.response.text();
        }
    });

    it('tokens 为空数组或字段缺失时一律拒绝', async () => {
        for (const externalApi of [{ enabled: true }, { enabled: true, tokens: [] }]) {
            const result = await authenticate(externalApi, 'Bearer anything');
            expect(result.ok).toBe(false);
            await result.response.text();
        }
    });

    it('未开启时即使 token 正确也拒绝', async () => {
        const result = await authenticate(
            { enabled: false, tokens: [{ name: 'default', token: 'secret-token' }] },
            'Bearer secret-token'
        );

        expect(result.ok).toBe(false);
        expect(result.response.status).toBe(403);
        await result.response.text();
    });

    it('正确的 token 通过，并返回令牌名称', async () => {
        const result = await authenticate(withToken('secret-token'), 'Bearer secret-token');

        expect(result.ok).toBe(true);
        expect(result.tokenName).toBe('default');
    });

    it('错误前缀或错误 token 拒绝', async () => {
        for (const authorization of ['Basic secret-token', 'Bearer wrong-token']) {
            const result = await authenticate(withToken('secret-token'), authorization);
            expect(result.ok, authorization).toBe(false);
            expect(result.response.status).toBe(401);
            await result.response.text();
        }
    });
});
