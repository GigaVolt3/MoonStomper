import js from "@eslint/js";
import globals from "globals";

export default [
    js.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.node,
                ...globals.browser, // sometimes Blob, FormData are used in Node fetch
                fetch: "readonly",
                AbortController: "readonly",
                Buffer: "readonly",
                setImmediate: "readonly",
                Blob: "readonly",
                FormData: "readonly"
            }
        },
        rules: {
            "no-unused-vars": "warn",
            "no-undef": "error",
            "no-empty": "warn",
            "no-useless-escape": "warn",
            "no-control-regex": "warn"
        }
    }
];
