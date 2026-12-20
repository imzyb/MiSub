import { describe, expect, it } from 'vitest';
import {
    getClientIp,
    getClientGeoInfo,
    getClientMeta,
} from '../../functions/utils/request-client-meta.js';

describe('request-client-meta', () => {
    it('prefers CF-Connecting-IP and reads geo fields including region', () => {
        const request = {
            headers: new Headers({
                'CF-Connecting-IP': '203.0.113.8',
                'X-Real-IP': '198.51.100.1',
                'X-Forwarded-For': '192.0.2.1, 10.0.0.1',
                'CF-IPCountry': 'JP',
            }),
            cf: {
                country: 'JP',
                region: 'Tokyo',
                city: 'Tokyo',
                asOrganization: 'Example ISP',
                asn: 64500,
            },
        };

        expect(getClientMeta(request)).toEqual({
            clientIp: '203.0.113.8',
            geoInfo: {
                country: 'JP',
                region: 'Tokyo',
                city: 'Tokyo',
                isp: 'Example ISP',
                asn: 64500,
            },
        });
    });

    it('falls back to X-Real-IP and the first X-Forwarded-For hop and rejects invalid values', () => {
        expect(
            getClientIp({
                headers: new Headers({ 'X-Forwarded-For': ' 2001:db8::1 , 10.0.0.1' }),
            })
        ).toBe('2001:db8::1');

        expect(
            getClientIp({
                headers: new Headers({ 'X-Forwarded-For': 'not-an-ip; drop table' }),
            })
        ).toBe('N/A');

        expect(
            getClientIp({
                headers: new Headers({ 'X-Real-IP': '198.51.100.9' }),
            })
        ).toBe('198.51.100.9');
    });

    it('uses CF-IPCountry header when request.cf is unavailable', () => {
        const geo = getClientGeoInfo({
            headers: new Headers({ 'CF-IPCountry': 'hk' }),
        });
        expect(geo.country).toBe('HK');
        expect(geo.region).toBe('');
        expect(geo.city).toBe('');
    });
});
