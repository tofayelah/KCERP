import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
    {
        ignores: ['dist/**/*', 'node_modules/**/*', 'public/**/*', 'storage/**/*', 'vendor/**/*'],
    },
    firebaseRulesPlugin.configs['flat/recommended'],
];
