/// <reference types="vite/client" />

declare module "virtual:private-piece-sets" {
    const sets: { label: string; value: string; css: string }[];
    export default sets;
}
