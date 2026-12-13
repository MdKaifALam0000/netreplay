import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleProfilesCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0] || 'list';

  // --- 1. List Profiles ---
  if (subAction === 'list') {
    const res: any = await ctx.client.listProfiles();
    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    const items = Array.isArray(res) ? res : (res.items || []);
    ctx.output.info(ctx.output.bold(`\nSaved Experiment Profiles (${items.length} of ${res.total ?? items.length}):\n`));
    const rows = items.map((p: any) => [
      p.id,
      p.name,
      p.target ? `${p.target.method || 'GET'} ${p.target.path || '/'}` : '-',
      Array.isArray(p.faults) ? p.faults.map((f: any) => f.type).join(', ') : '-',
      p.requestCount ?? 10,
      p.createdAt ? p.createdAt.slice(0, 10) : '-',
    ]);

    ctx.output.table(['Profile ID', 'Name', 'Target', 'Configured Faults', 'Requests', 'Created'], rows);
    return EXIT_CODES.SUCCESS;
  }

  // --- 2. Get Profile ---
  if (subAction === 'get') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Profile ID is required. Usage: netreplay profiles get <profile-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const profile = await ctx.client.getProfile(id);
    if (ctx.options.json) {
      ctx.output.json(profile);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold(`\nProfile: ${profile.name} (${profile.id})\n`));
    ctx.output.info(`- Description:    ${profile.description || 'No description'}`);
    ctx.output.info(`- Engine:         ${profile.engine || 'toxiproxy'}`);
    ctx.output.info(`- Target Path:    ${profile.target?.path || '/'}`);
    ctx.output.info(`- Target Method:  ${profile.target?.method || 'GET'}`);
    ctx.output.info(`- Request Count:  ${profile.requestCount ?? 10}`);
    ctx.output.info(`- Timeout (ms):   ${profile.requestTimeoutMs ?? 2000}`);
    ctx.output.info(`- Faults:         ${JSON.stringify(profile.faults, null, 2)}`);
    ctx.output.info('');
    return EXIT_CODES.SUCCESS;
  }

  // --- 3. Create Profile ---
  if (subAction === 'create') {
    let filePath: string | null = null;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--file' || args[i] === '-f') {
        filePath = args[i + 1] || null;
        i++;
      }
    }

    if (!filePath) {
      ctx.output.error('Missing required option: --file <path>. Usage: netreplay profiles create --file <path>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const resolvedPath = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(resolvedPath)) {
      ctx.output.error(`Profile file not found at: ${resolvedPath}`);
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let parsedContent: any;
    try {
      const rawText = fs.readFileSync(resolvedPath, 'utf8');
      parsedContent = JSON.parse(rawText);
    } catch (err: any) {
      ctx.output.error(`Failed to parse profile JSON in '${resolvedPath}': ${err.message}`);
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    // Client-side validation of required profile fields
    if (!parsedContent.name || typeof parsedContent.name !== 'string') {
      ctx.output.error("Invalid profile configuration: Field 'name' is required and must be a string.");
      return EXIT_CODES.INVALID_ARGUMENTS;
    }
    if (!parsedContent.target || typeof parsedContent.target !== 'object') {
      ctx.output.error("Invalid profile configuration: Field 'target' is required.");
      return EXIT_CODES.INVALID_ARGUMENTS;
    }
    if (!Array.isArray(parsedContent.faults)) {
      ctx.output.error("Invalid profile configuration: Field 'faults' must be an array.");
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const created = await ctx.client.createProfile(parsedContent);

    if (ctx.options.json) {
      ctx.output.json(created);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.success(`Profile created successfully: ${created.name} (ID: ${created.id})`);
    return EXIT_CODES.SUCCESS;
  }

  // --- 4. Delete Profile ---
  if (subAction === 'delete') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Profile ID is required. Usage: netreplay profiles delete <profile-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const hasYesFlag = args.includes('--yes') || args.includes('-y') || args.includes('--force');

    if (!hasYesFlag) {
      if (process.stdin.isTTY) {
        const confirmed = await askConfirmation(`Are you sure you want to delete profile '${id}'? [y/N]: `);
        if (!confirmed) {
          ctx.output.info('Profile deletion cancelled.');
          return EXIT_CODES.SUCCESS;
        }
      } else {
        ctx.output.error(
          `Confirmation required to delete profile '${id}'. Pass --yes (or -y) in non-interactive scripts.`
        );
        return EXIT_CODES.INVALID_ARGUMENTS;
      }
    }

    await ctx.client.deleteProfile(id);

    if (ctx.options.json) {
      ctx.output.json({ deleted: true, id });
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.success(`Profile '${id}' deleted successfully.`);
    return EXIT_CODES.SUCCESS;
  }

  ctx.output.error(
    `Unknown profiles action '${subAction}'. Expected 'list', 'get', 'create', or 'delete'.`
  );
  return EXIT_CODES.INVALID_ARGUMENTS;
}

function askConfirmation(promptText: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(promptText, (answer: string) => {
      rl.close();
      const trimmed = answer.trim().toLowerCase();
      resolve(trimmed === 'y' || trimmed === 'yes');
    });
  });
}
