export class DataSharingLauncher {
    constructor(element, invalidate) {
        this.element = element;
        invalidate();
    }

    beforeRender() {}

    afterRender() {
        this.syncIcon();
    }

    updateHostContext(context) {
        this.syncIcon(context.pluginIcon);
    }

    syncIcon(url = this.element.dataset.pluginIcon) {
        const icon = this.element.querySelector('.app-plugin-tool-icon-image');
        if (icon && url) icon.src = url;
    }

    openPanel() {
        return globalThis.assistOS.UI.openPluginPanel('dataSharingAgent/data-sharing');
    }
}
