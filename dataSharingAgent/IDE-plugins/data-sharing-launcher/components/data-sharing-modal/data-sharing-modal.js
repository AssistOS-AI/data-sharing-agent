export class DataSharingModal {
    constructor(element, invalidate) {
        this.element = element;
        invalidate();
    }

    beforeRender() {}

    afterRender() {}

    closeModal() {
        assistOS.UI.closeModal(this.element);
    }
}
