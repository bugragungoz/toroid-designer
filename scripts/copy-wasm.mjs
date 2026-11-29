import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('ui/public', { recursive: true });
copyFileSync('target/wasm32-unknown-unknown/release/toroid_wasm.wasm', 'ui/public/toroid_wasm.wasm');
console.log('copied toroid_wasm.wasm -> ui/public/');
