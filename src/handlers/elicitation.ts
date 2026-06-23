import type {
  CompleteElicitationNotification,
  CreateElicitationRequest,
  CreateElicitationResponse,
} from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import { log } from '../utils/logger';

export class ElicitationHandler {
  cancelForSession(sessionId: string): void {
    log(`elicitation cancel requested for session ${sessionId.slice(0, 8)}`);
  }

  async createElicitation(params: CreateElicitationRequest): Promise<CreateElicitationResponse> {
    log(`elicitation/create (${params.mode}): ${params.message.slice(0, 120)}`);

    if (params.mode === 'url') {
      const choice = await vscode.window.showInformationMessage(
        params.message,
        { modal: true },
        'Open URL',
        'Cancel',
      );
      if (choice === 'Open URL') {
        await vscode.env.openExternal(vscode.Uri.parse(params.url));
        return { action: 'accept' };
      }
      return { action: 'cancel' };
    }

    const schema = params.requestedSchema as {
      properties?: Record<string, { title?: string; description?: string; type?: string }>;
      required?: string[];
    };
    const properties = schema.properties ?? {};
    const values: Record<string, string> = {};

    for (const [name, field] of Object.entries(properties)) {
      const input = await vscode.window.showInputBox({
        title: params.message,
        prompt: field.title ?? name,
        placeHolder: field.description ?? '',
        ignoreFocusOut: true,
      });
      if (input === undefined) {
        return { action: 'cancel' };
      }
      values[name] = input;
    }

    log(`elicitation form values: ${JSON.stringify(values)}`);
    return { action: 'accept', content: values };
  }

  async completeElicitation(_params: CompleteElicitationNotification): Promise<void> {
    return;
  }
}
