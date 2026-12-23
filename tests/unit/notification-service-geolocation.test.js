import { afterEach, describe, expect, it, vi } from 'vitest';

describe('notification-service IP geolocation fallback', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('uses ip.cn location and supplements ASN from the next provider', async () => {
        const testIp = '111.247.40.93';
        const ipCnHtml = `
      <meta name="description" content="ip.cn提供IP地址免费在线查询，${testIp}归属地为：中国 台湾 中華電信，提供精准的IP地址归属地查询服务">
      <th><span>所在地理位置</span></th><td><span>中国 台湾</span></td>`;
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(ipCnHtml, { status: 200, headers: { 'Content-Type': 'text/html' } })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        success: true,
                        country: 'China',
                        city: 'Fallback City',
                        connection: { org: 'Fallback ISP', asn: 9808 },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id' },
            '<b>订阅被访问</b>',
            testIp
        );

        expect(sent).toBe(true);
        expect(fetchMock.mock.calls[0][0]).toBe(`https://ip.cn/ip/${testIp}.html`);
        expect(fetchMock.mock.calls[0][1]).toMatchObject({
            redirect: 'manual',
            headers: expect.objectContaining({ Referer: 'https://ip.cn/' }),
        });
        expect(fetchMock).toHaveBeenNthCalledWith(
            2,
            `https://ipwho.is/${testIp}`,
            expect.any(Object)
        );
        const telegramPayload = JSON.parse(fetchMock.mock.calls[2][1].body);
        expect(telegramPayload.text).toContain('中国');
        expect(telegramPayload.text).toContain('台湾');
        expect(telegramPayload.text).toContain('中華電信');
        expect(telegramPayload.text).toContain('AS9808');
        expect(telegramPayload.text).not.toContain('Fallback City');
        expect(telegramPayload.text).not.toContain('Fallback ISP');
    });

    it('keeps the table location clean when the description carrier is unknown', async () => {
        const testIp = '111.247.40.93';
        const ipCnHtml = `
      <meta name="description" content="ip.cn提供IP地址免费在线查询，${testIp}归属地为：中国 台湾 未知接入商，提供精准的IP地址归属地查询服务">
      <th><span>所在地理位置</span></th><td><span>中国 台湾</span></td>`;
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response(ipCnHtml, { status: 200, headers: { 'Content-Type': 'text/html' } })
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        success: true,
                        country: 'China',
                        city: 'Fallback City',
                        connection: { org: 'Fallback ISP', asn: 9808 },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        expect(
            await sendEnhancedTgNotification(
                { BotToken: 'bot-token', ChatID: 'chat-id' },
                '<b>订阅被访问</b>',
                testIp
            )
        ).toBe(true);

        const telegramPayload = JSON.parse(fetchMock.mock.calls[2][1].body);
        expect(telegramPayload.text).toContain('中国');
        expect(telegramPayload.text).toContain('台湾');
        expect(telegramPayload.text).toContain('Fallback ISP');
        expect(telegramPayload.text).toContain('AS9808');
        expect(telegramPayload.text).not.toContain('未知接入商');
        expect(telegramPayload.text).not.toContain('Fallback City');
    });

    it('falls back to ipapi.co when ip.cn is blocked and ipwho.is fails', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/' } })
            )
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        country_name: 'China',
                        city: 'Shanghai',
                        org: 'Example ISP',
                        asn: 'AS64500',
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id' },
            '<b>订阅被访问</b>',
            '1.2.3.4',
            '<b>节点数:</b> <code>2</code>'
        );

        expect(sent).toBe(true);
        expect(fetchMock.mock.calls[0][0]).toBe('https://ip.cn/ip/1.2.3.4.html');
        expect(fetchMock).toHaveBeenNthCalledWith(
            2,
            'https://ipwho.is/1.2.3.4',
            expect.any(Object)
        );
        expect(fetchMock).toHaveBeenNthCalledWith(
            3,
            'https://ipapi.co/1.2.3.4/json/',
            expect.any(Object)
        );
        const telegramPayload = JSON.parse(fetchMock.mock.calls[3][1].body);
        expect(telegramPayload.text).toContain('China');
        expect(telegramPayload.text).toContain('Shanghai');
        expect(telegramPayload.text).toContain('Example ISP');
        expect(telegramPayload.text).toContain('AS64500');
    });

    it('uses Cloudflare geo override without external IP lookups', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id' },
            '<b>订阅被访问</b>',
            '203.0.113.8',
            '',
            {
                country: 'JP',
                region: 'Tokyo',
                city: 'Tokyo',
                isp: 'Amazon Data Services Japan',
                asn: 16509,
            }
        );

        expect(sent).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toBe(
            'https://api.telegram.org/botbot-token/sendMessage'
        );
        const telegramPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(telegramPayload.text).toContain('JP');
        expect(telegramPayload.text).toContain('Tokyo');
        expect(telegramPayload.text).toContain('Amazon Data Services Japan');
        expect(telegramPayload.text).toContain('AS16509');
    });
    it('falls back to ip2location.io when earlier providers fail', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ip: '8.8.8.8',
                        country_code: 'US',
                        country_name: 'United States of America',
                        region_name: 'California',
                        city_name: 'Mountain View',
                        latitude: 37.38605,
                        longitude: -122.08385,
                        zip_code: '94043',
                        time_zone: '-08:00',
                        asn: '15169',
                        as: 'Google LLC',
                        is_proxy: false,
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id' },
            '<b>订阅被访问</b>',
            '8.8.8.8'
        );

        expect(sent).toBe(true);
        expect(fetchMock).toHaveBeenNthCalledWith(
            5,
            'https://api.ip2location.io/?ip=8.8.8.8',
            expect.any(Object)
        );
        const telegramPayload = JSON.parse(fetchMock.mock.calls[5][1].body);
        expect(telegramPayload.text).toContain('United States of America');
        expect(telegramPayload.text).toContain('Mountain View');
        expect(telegramPayload.text).toContain('Google LLC');
        expect(telegramPayload.text).toContain('AS15169');
    });

    it('sends Authorization Bearer header to ip2location.io when IP2LocationApiKey is set', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ip: '8.8.8.8',
                        country_code: 'US',
                        country_name: 'United States of America',
                        city_name: 'Mountain View',
                        asn: '15169',
                        as: 'Google LLC',
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id', IP2LocationApiKey: 'test-ip2l-key' },
            '<b>订阅被访问</b>',
            '8.8.8.8'
        );

        expect(sent).toBe(true);
        expect(fetchMock.mock.calls[4][0]).toBe('https://api.ip2location.io/?ip=8.8.8.8');
        expect(fetchMock.mock.calls[4][1]).toMatchObject({
            headers: expect.objectContaining({ Authorization: 'Bearer test-ip2l-key' }),
        });
    });

    it('falls back to internetdata.io when earlier providers fail', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ip: '8.8.8.8',
                        location: { country: 'US', country_name: 'United States' },
                        asn: { asn: 15169, name: 'Google LLC', domain: 'google.com' },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id' },
            '<b>订阅被访问</b>',
            '8.8.8.8'
        );

        expect(sent).toBe(true);
        expect(fetchMock.mock.calls[5][0]).toBe('https://api.internetdata.io/8.8.8.8');
        expect(fetchMock.mock.calls[5][1].headers).toBeUndefined();
        const telegramPayload = JSON.parse(fetchMock.mock.calls[6][1].body);
        expect(telegramPayload.text).toContain('United States');
        expect(telegramPayload.text).toContain('Google LLC');
        expect(telegramPayload.text).toContain('AS15169');
    });

    it('sends Authorization Bearer header to internetdata.io when InternetDataApiKey is set', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(new Response('', { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ip: '8.8.8.8',
                        location: {
                            country: 'US',
                            country_name: 'United States',
                            city: 'Mountain View',
                        },
                        asn: { asn: 15169, name: 'Google LLC' },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);

        const { sendEnhancedTgNotification } =
            await import('../../functions/services/notification-service.js');
        const sent = await sendEnhancedTgNotification(
            { BotToken: 'bot-token', ChatID: 'chat-id', InternetDataApiKey: 'test-id-key' },
            '<b>订阅被访问</b>',
            '8.8.8.8'
        );

        expect(sent).toBe(true);
        expect(fetchMock.mock.calls[5][0]).toBe('https://api.internetdata.io/8.8.8.8');
        expect(fetchMock.mock.calls[5][1]).toMatchObject({
            headers: expect.objectContaining({ Authorization: 'Bearer test-id-key' }),
        });
        const telegramPayload = JSON.parse(fetchMock.mock.calls[6][1].body);
        expect(telegramPayload.text).toContain('Mountain View');
    });
});
