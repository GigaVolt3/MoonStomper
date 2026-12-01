import js from "@eslint/js";
import globals from "globals";

export default [
    js.configs.recommended,
    {
        // scripts/memory-benchmark.mjs is syntactically broken (node --check
        // fails on a mangled string at line 31), so it cannot be linted until
        // it is repaired or removed. Flagged as a cleanup candidate.
        ignores: ["scripts/memory-benchmark.mjs"]
    },
    {
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.node,
                ...globals.browser,
                fetch: "readonly",
                AbortController: "readonly",
                Buffer: "readonly",
                setImmediate: "readonly",
                Blob: "readonly",
                FormData: "readonly",

                lucide: "readonly",
                ace: "readonly",
                Diff: "readonly",
                loadTable: "readonly",
                botControl: "readonly",
                wikiAddBlock: "readonly",
                wikiCopyBlocks: "readonly",
                wikiPasteBlocks: "readonly",
                wikiShowInsertMenu: "readonly",
                wikiEditBlock: "readonly",
                wikiDeleteBlock: "readonly",
                wikiInsertAtPointNested: "readonly",
                wikiEditBlockFromButton: "readonly",
                wikiDeleteBlockFromButton: "readonly",
                wikiGoHome: "readonly",
                wikiAdminSaveCategoryOrder: "readonly",
                wikiAdminSavePageOrder: "readonly"
            }
        },
        rules: {
            "no-unused-vars": "warn",
            "no-undef": "error",
            "no-empty": ["warn", { "allowEmptyCatch": true }],
            "no-useless-escape": "warn",
            "no-control-regex": "warn"
        }
    },
    {
        // Cloudflare Workers runtime globals for the edge worker (single-file deploy).
        files: ["cloudflare-worker/**/*.js"],
        languageOptions: {
            globals: {
                ...globals.node,
                ...globals.browser,
                ...globals.serviceworker,
                caches: "readonly",
                WebSocketPair: "readonly"
            }
        }
    },
    {
        // CommonJS scripts keep require/module/exports semantics.
        files: ["scripts/**/*.cjs"],
        languageOptions: {
            sourceType: "commonjs",
            globals: {
                ...globals.node,
                require: "readonly",
                module: "writable",
                exports: "writable"
            }
        }
    }
];
