<script setup>
    import { ref } from 'vue';
    import { useI18n } from '../../i18n/index.js';
    import Button from '../ui/Button.vue';

    const { t } = useI18n();

    const emit = defineEmits(['success']);
    const password = ref('');
    const isLoading = ref(false);
    const error = ref('');
    const showPassword = ref(false);
    // 与 BrandLogo 一致：用打包后的 /assets/logo-*.png，
    // 避免登录页向受伪装守卫的 /logo.png 发请求导致图标永远 404。
    import logoUrl from '../../assets/logo.png';

    const logoFailed = ref(false);

    const props = defineProps({
        login: Function,
    });

    const submitLogin = async () => {
        if (!password.value) {
            error.value = t('login.passwordRequired');
            return;
        }
        isLoading.value = true;
        error.value = '';
        try {
            await props.login(password.value);
        } catch (err) {
            error.value = err.message || t('login.unknownError');
        } finally {
            isLoading.value = false;
        }
    };
</script>

<template>
    <div class="w-full max-w-[420px] md:max-w-[480px] lg:max-w-[520px] relative z-10 px-6">
        <div
            class="relative bg-white/70 dark:bg-slate-900/70 backdrop-blur-2xl border border-white/50 dark:border-white/10 rounded-[2rem] p-10 shadow-[0_8px_40px_-12px_rgba(0,0,0,0.1)] dark:shadow-none overflow-hidden transition-all duration-500 hover:shadow-[0_20px_60px_-12px_rgba(0,0,0,0.15)]"
        >
            <div class="flex flex-col items-center relative z-10">
                <div class="w-24 h-24 mb-8 relative group cursor-default">
                    <div
                        class="w-full h-full flex items-center justify-center relative z-10 animate-float-slow"
                    >
                        <img
                            v-if="!logoFailed"
                            width="96"
                            height="96"
                            :src="logoUrl"
                            alt="MiSub"
                            class="drop-shadow-2xl"
                            @error="logoFailed = true"
                        />
                        <svg
                            v-else
                            width="96"
                            height="96"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            class="text-primary-500 drop-shadow-2xl"
                            aria-hidden="true"
                        >
                            <circle cx="12" cy="12" r="9" />
                            <path d="M3.6 9h16.8M3.6 15h16.8" />
                            <path d="M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
                        </svg>
                    </div>
                </div>

                <div class="text-center mb-10 animate-fade-in-up">
                    <h1
                        class="text-3xl font-bold text-gray-900 dark:text-white mb-2 tracking-tight"
                    >
                        {{ t('login.welcomeBack') }}
                    </h1>
                    <p class="text-base text-gray-500 dark:text-gray-400 font-medium">
                        {{ t('login.verifyIdentity') }}
                    </p>
                </div>
            </div>

            <form @submit.prevent="submitLogin" class="space-y-8 relative z-10 w-full mb-4">
                <div class="relative w-full group" :class="{ 'animate-shake': error }">
                    <div
                        class="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none transition-colors"
                        :class="
                            error
                                ? 'text-red-500'
                                : 'text-gray-500 dark:text-gray-400 group-focus-within:text-primary-500'
                        "
                    >
                        <svg
                            v-if="!error"
                            xmlns="http://www.w3.org/2000/svg"
                            class="h-5 w-5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                        >
                            <path
                                fill-rule="evenodd"
                                d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z"
                                clip-rule="evenodd"
                            />
                        </svg>
                        <svg
                            v-else
                            xmlns="http://www.w3.org/2000/svg"
                            class="h-5 w-5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                        >
                            <path
                                fill-rule="evenodd"
                                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                                clip-rule="evenodd"
                            />
                        </svg>
                    </div>
                    <input
                        v-model="password"
                        @input="error = ''"
                        :type="showPassword ? 'text' : 'password'"
                        :placeholder="t('login.passwordPlaceholder')"
                        autocomplete="current-password"
                        :disabled="isLoading"
                        aria-controls="login-password-error"
                        :aria-invalid="error ? 'true' : 'false'"
                        :aria-describedby="error ? 'login-password-error' : undefined"
                        class="w-full bg-transparent border misub-radius-lg py-3.5 pl-11 pr-12 outline-none transition-all duration-300 disabled:opacity-50"
                        :class="[
                            error
                                ? 'border-red-500 text-red-500 placeholder-red-300 focus:border-red-500 focus-visible:ring-1 focus-visible:ring-red-500/50'
                                : 'border-gray-200 dark:border-white/20 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-600 focus:border-primary-500 dark:focus:border-primary-400 focus-visible:ring-1 focus-visible:ring-primary-500/50 dark:focus-visible:ring-primary-400/50',
                        ]"
                        :aria-label="t('login.passwordPlaceholder')"
                    />
                    <button
                        type="button"
                        @click="showPassword = !showPassword"
                        class="absolute inset-y-0 right-0 pr-4 flex items-center text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50 rounded-r-[1rem]"
                        :aria-label="
                            showPassword ? t('login.hidePassword') : t('login.showPassword')
                        "
                    >
                        <svg
                            v-if="showPassword"
                            xmlns="http://www.w3.org/2000/svg"
                            class="h-5 w-5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                        >
                            <path
                                fill-rule="evenodd"
                                d="M3.707 2.293a1 1 0 00-1.414 1.414l14 14a1 1 0 001.414-1.414l-1.473-1.473A10.014 10.014 0 0019.542 10C18.268 5.943 14.478 3 10 3a9.958 9.958 0 00-4.512 1.074l-1.78-1.781zm4.261 4.26l1.514 1.515a2.003 2.003 0 012.45 2.45l1.514 1.514a4 4 0 00-5.478-5.478z"
                                clip-rule="evenodd"
                            />
                            <path
                                d="M12.454 16.697L9.75 13.992a4 4 0 01-3.742-3.741L2.335 6.578A9.98 9.98 0 00.458 10c1.274 4.057 5.065 7 9.542 7 .847 0 1.669-.105 2.454-.303z"
                            />
                        </svg>
                        <svg
                            v-else
                            xmlns="http://www.w3.org/2000/svg"
                            class="h-5 w-5"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                        >
                            <path d="M10 12a2 2 0 100-4 2 2 0 000 4z" />
                            <path
                                fill-rule="evenodd"
                                d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.064 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
                                clip-rule="evenodd"
                            />
                        </svg>
                    </button>
                    <transition name="fade">
                        <p
                            v-if="error"
                            id="login-password-error"
                            role="alert"
                            class="absolute top-full mt-2 left-0 right-0 text-center text-xs text-red-500 font-bold tracking-wide flex items-center justify-center gap-1"
                        >
                            {{ error }}
                        </p>
                    </transition>
                </div>

                <Button
                    type="submit"
                    class="w-full relative overflow-hidden"
                    :loading="isLoading"
                    variant="primary"
                    size="lg"
                >
                    <template v-if="!isLoading">
                        <span class="relative z-10">{{ t('login.authorizeLogin') }}</span>
                    </template>
                    <template v-else>
                        <span>{{ t('login.verifying') }}</span>
                    </template>
                </Button>
            </form>
        </div>

        <div class="mt-8 text-center animate-fade-in-up animation-delay-300">
            <a
                href="/"
                class="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 text-sm text-gray-500 dark:text-gray-400 font-medium transition-all hover:-translate-y-0.5 hover:shadow-lg"
            >
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="h-4 w-4"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                >
                    <path
                        fill-rule="evenodd"
                        d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z"
                        clip-rule="evenodd"
                    />
                </svg>
                {{ t('login.backHome') }}
            </a>
        </div>
    </div>
</template>

<style scoped>
    @keyframes shake {
        0%,
        100% {
            transform: translateX(0);
        }
        25% {
            transform: translateX(-4px);
        }
        75% {
            transform: translateX(4px);
        }
    }

    .animate-shake {
        animation: shake 0.4s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
    }

    @keyframes blob {
        0%,
        100% {
            transform: translate(0, 0) scale(1);
        }
        33% {
            transform: translate(30px, -50px) scale(1.1);
        }
        66% {
            transform: translate(-20px, 20px) scale(0.9);
        }
    }

    @keyframes float-slow {
        0%,
        100% {
            transform: translateY(0);
        }
        50% {
            transform: translateY(-10px);
        }
    }

    @keyframes pulse-slow {
        0%,
        100% {
            opacity: 0.1;
            transform: scale(1);
        }
        50% {
            opacity: 0.2;
            transform: scale(1.05);
        }
    }

    @keyframes gradient-rotate {
        0% {
            transform: rotate(0deg);
        }
        100% {
            transform: rotate(360deg);
        }
    }

    @keyframes fade-in-up {
        from {
            opacity: 0;
            transform: translateY(20px);
        }
        to {
            opacity: 1;
            transform: translateY(0);
        }
    }

    .animate-blob {
        animation: blob 8s ease-in-out infinite;
    }

    .animate-float-slow {
        animation: float-slow 6s ease-in-out infinite;
    }

    .animate-pulse-slow {
        animation: pulse-slow 4s ease-in-out infinite;
    }

    .animate-gradient-rotate {
        animation: gradient-rotate 20s linear infinite;
    }

    .animate-fade-in-up {
        animation: fade-in-up 0.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .animation-delay-2000 {
        animation-delay: 2s;
    }

    .animation-delay-300 {
        animation-delay: 0.3s;
    }

    .fade-enter-active,
    .fade-leave-active {
        transition: opacity 0.2s ease;
    }

    .fade-enter-from,
    .fade-leave-to {
        opacity: 0;
    }

    @media (prefers-reduced-motion: reduce) {
        .animate-blob,
        .animate-float-slow,
        .animate-pulse-slow,
        .animate-gradient-rotate,
        .animate-fade-in-up,
        .animate-shake {
            animation: none !important;
        }
    }
</style>
