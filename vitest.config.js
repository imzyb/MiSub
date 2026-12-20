import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
    plugins: [vue()],
    test: {
        globals: true,
        environment: 'happy-dom',
        setupFiles: ['./tests/setup.js'],
        passWithNoTests: true,
        include: ['tests/**/*.{test,spec}.{js,ts}'],
        // 默认 5 秒在整包并发时不够：入口与订阅链路的模块图很大，高负载下仅转换导入就可能超时，
        // 单独跑却稳定通过。放宽到 15 秒，避免「提交前必跑」出现假失败。
        testTimeout: 15000,
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            include: ['src/**/*.{js,vue}', 'functions/**/*.js'],
            exclude: ['node_modules', 'dist', 'dev-dist'],
        },
    },
    resolve: {
        alias: {
            '@': '/src',
        },
    },
});
