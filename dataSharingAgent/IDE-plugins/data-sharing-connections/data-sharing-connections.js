import { callAgentTool, ensureSuccess, parseToolResult } from '/explorer/services/infrastructure/explorerApi.js';

async function call(action, input = {}) {
    const raw = await callAgentTool('dataSharingAgent', `data_sharing_${action}`, input, { raw: true });
    ensureSuccess(raw);
    const result = parseToolResult(raw);
    if (!result?.ok) throw new Error(result?.error || 'Could not update Data Sharing connections.');
    return result;
}

export class DataSharingConnections {
    constructor(element, invalidate) {
        this.element = element;
        invalidate();
    }

    beforeRender() {}

    afterRender() {
        this.status = this.element.querySelector('[data-status]');
        this.load().catch(error => { this.status.textContent = error.message; });
    }

    async load() {
        const { items } = await call('connections');
        this.renderProviders(items.filter(item => !item.kind));
        this.renderSources(items.filter(item => item.kind));
    }

    renderProviders(items) {
        const select = this.element.querySelector('[data-providers]');
        select.replaceChildren(new Option('Select a provider', ''), ...items.map(item => new Option(
            item.name + (item.enabled ? ' · Enabled' : ' · Disabled'), item.provider
        )));
        select.disabled = items.length === 0;
        select.onchange = async () => {
            const connection = items.find(item => item.provider === select.value);
            if (!connection) return;
            select.value = '';
            select.disabled = true;
            this.status.textContent = '';
            try {
                const dialog = await this.openProvider(connection);
                dialog.addEventListener('close', () => select.focus(), { once: true });
            } catch (error) {
                this.status.textContent = error.message;
            } finally {
                select.disabled = false;
            }
        };
    }

    async openProvider(connection) {
        const dialog = await assistOS.UI.showModal('data-sharing-modal');
        const component = dialog.querySelector('data-sharing-modal');
        const form = component.querySelector('form');
        component.querySelector('[data-title]').textContent = connection.name;
        form.querySelector('[data-body]').append(this.element.querySelector('[data-provider-fields]').content.cloneNode(true));
        const { enabled, origin, token, clearToken } = form.elements;
        const status = form.querySelector('[role=status]');
        const save = form.querySelector('[type=submit]');
        const test = document.createElement('button');
        test.type = 'button';
        test.className = 'gray-button';
        test.textContent = 'Test saved connection';
        save.before(test);
        save.hidden = false;
        origin.replaceChildren(...connection.services.map(service => new Option(service.name, service.origin)));
        form.querySelector('[data-service-field]').hidden = connection.services.length === 1;

        const apply = () => {
            form.querySelector('[data-provider-state]').textContent = connection.enabled ? 'Enabled' : 'Disabled';
            enabled.checked = connection.enabled;
            origin.value = connection.origin;
            token.value = '';
            token.placeholder = connection.hasToken ? 'Token saved' : '';
            clearToken.checked = false;
            form.querySelector('[data-clear-token]').hidden = !connection.hasToken;
            test.disabled = !connection.enabled;
        };
        const run = async (message, action) => {
            const controls = [...form.elements].filter(control => !control.disabled);
            controls.forEach(control => { control.disabled = true; });
            status.textContent = message;
            try {
                status.textContent = await action();
            } catch (error) {
                status.textContent = error.message;
            } finally {
                controls.forEach(control => { control.disabled = false; });
                test.disabled = !connection.enabled;
            }
        };

        apply();
        form.onsubmit = event => {
            event.preventDefault();
            const input = {
                provider: connection.provider, enabled: enabled.checked, origin: origin.value,
                token: token.value.trim(), clearToken: clearToken.checked,
            };
            return run('Saving connection…', async () => {
                const { connection: saved } = await call('save_connection', input);
                Object.assign(connection, saved);
                apply();
                const option = [...this.element.querySelector('[data-providers]').options]
                    .find(option => option.value === connection.provider);
                if (option) option.textContent = connection.name + (connection.enabled ? ' · Enabled' : ' · Disabled');
                return 'Connection saved.';
            });
        };
        test.onclick = () => run('Testing saved connection…', async () => {
            const { count } = await call('test_connection', { provider: connection.provider });
            return 'Connected. ' + count + (count === 1 ? ' sample dataset.' : ' sample datasets.');
        });
        return dialog;
    }

    renderSources(items) {
        const list = this.element.querySelector('[data-sources]');
        list.replaceChildren();
        const add = this.element.querySelector('[data-add]');
        add.onclick = () => this.editSource();
        add.disabled = false;
        for (const item of items) {
            const row = document.createElement('div');
            row.className = 'settings-card-actions';
            const edit = document.createElement('button');
            edit.className = 'gray-button';
            edit.textContent = item.name + (item.enabled ? ' · Edit' : ' · Disabled');
            edit.onclick = () => this.editSource(item);
            const test = document.createElement('button');
            test.className = 'gray-button';
            test.textContent = 'Test connection';
            test.disabled = !item.enabled;
            test.onclick = async () => {
                test.disabled = true;
                this.status.textContent = 'Testing…';
                try {
                    const { count } = await call('test_connection', { provider: item.provider });
                    this.status.textContent = count === 0 ? 'Connected. This catalog contains no datasets.'
                        : 'Connected. ' + count + (count === 1 ? ' dataset visible.' : ' datasets visible.');
                } catch (error) {
                    this.status.textContent = error.message;
                } finally {
                    test.disabled = false;
                }
            };
            const remove = document.createElement('button');
            remove.className = 'gray-button';
            remove.textContent = 'Remove connection';
            remove.onclick = async () => {
                if (!await assistOS.UI.showModal('confirm-action-modal', {
                    message: 'Remove this external catalog from the list of sources?'
                }, true)) return;
                remove.disabled = true;
                try {
                    const { origin, name } = item;
                    await call('save_source', { origin, name, enabled: false, remove: true });
                    this.renderSources((await call('connections')).items.filter(source => source.kind));
                    this.status.textContent = 'Connection removed.';
                } catch (error) {
                    this.status.textContent = error.message;
                    remove.disabled = false;
                }
            };
            row.append(edit, test, remove);
            list.append(row);
        }
    }

    async editSource(item = {}) {
        try {
            const dialog = await assistOS.UI.showModal('data-sharing-modal');
            this.configureSourceEditor(dialog, item);
        } catch (error) {
            this.status.textContent = error.message;
        }
    }

    configureSourceEditor(dialog, item) {
        const component = dialog.querySelector('data-sharing-modal');
        const form = component.querySelector('form');
        form.querySelector('[data-body]').append(this.element.querySelector('[data-source-fields]').content.cloneNode(true));
        component.querySelector('[data-title]').textContent = item.kind ? 'Edit DCAT catalog' : 'Add DCAT catalog';
        const save = form.querySelector('[type=submit]');
        save.hidden = false;
        const { label, origin, enabled } = form.elements;
        const status = form.querySelector('[role=status]');
        label.value = item.name || '';
        origin.value = item.origin || '';
        origin.readOnly = Boolean(item.kind);
        enabled.checked = item.enabled ?? true;
        form.onsubmit = async event => {
            event.preventDefault();
            save.disabled = true;
            try {
                await call('save_source', {
                    name: label.value, origin: origin.value.trim(), enabled: enabled.checked
                });
                const { items } = await call('connections');
                this.renderSources(items.filter(source => source.kind));
                assistOS.UI.closeModal(component);
                this.status.textContent = 'Connection saved.';
            } catch (error) {
                status.textContent = error.message;
            } finally {
                save.disabled = false;
            }
        };
    }

}
