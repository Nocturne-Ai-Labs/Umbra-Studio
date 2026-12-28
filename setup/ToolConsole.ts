import { createInterface } from 'node:readline';

export const CONFIG = {
    comfyui: {
        id: 'comfyui' as const,
        name: 'ComfyUI',
        dir: 'ComfyUI',
        repo: 'https://github.com/comfyanonymous/ComfyUI.git',
        branch: 'master',
        search: ['comfyui', 'comfy']
    },
    aitoolkit: {
        id: 'aitoolkit' as const,
        name: 'AI-Toolkit',
        dir: 'AI-Toolkit',
        repo: 'https://github.com/ostris/ai-toolkit.git',
        branch: 'main',
        search: ['ai-toolkit', 'aitoolkit']
    },
};

export const c = {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    red: '\x1b[31m',
    cyan: '\x1b[36m'
};

export function log(icon: string, message: string) {
    console.log(`  ${icon} ${message}`);
}

export function prompt(question: string): Promise<string> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => {
        rl.question(question, answer => {
            resolve(answer.trim());
            rl.close();
        });
    });
}

export async function confirmed(question: string) {
    return /^(y|yes)$/i.test(await prompt(question));
}
