define([
    'jquery',
    'Magento_Payment/js/view/payment/cc-form',
    'Magento_Ui/js/model/messageList',
    'Magento_Checkout/js/model/full-screen-loader',
    'Fiserv_Payments/js/ch-adapter',
    'Fiserv_Payments/js/action/create-commercehub-enriched-session',
    'Magento_Checkout/js/model/quote',
    'Magento_Checkout/js/checkout-data',
    'Magento_Checkout/js/action/select-payment-method',
    'ko',
    'mage/translate'
], function (
    $,
    Component,
    globalMessageList,
    fullScreenLoader,
    chAdapter,
    chSession,
    quote,
    checkoutData,
    selectPaymentMethodAction,
    ko,
    $t
) {
    'use strict';

    const CONTAINER_ID = 'klarna-button-container';
    const VAULT_CODE = 'fiserv_klarna_vault';

    return Component.extend({
        defaults: {
            template: 'Fiserv_Payments/payment/commercehub/klarna-form',
            code: 'fiserv_klarna',
            paymentPayload: {
                sessionId: null
            },
            isPlaceOrderActionAllowed: ko.observable(false),
            initializedAmount: 0.00,
            klarnaComponent: null,
            loadGeneration: 0,
            loading: false,
            reloadPending: false,
            totalsSubscription: null,
            savedTokenHash: '',
            savedTokenNotice: '',
            canSave: false
        },

        initObservable: function () {
            this._super().observe([
                'active',
                'selectedToken',
                'savePaymentMethod'
            ]);

            return this;
        },

        initialize: function () {
            this._super();

            const config = this.getPaymentConfig();

            this.savedTokenHash = config.savedTokenHash || '';
            this.savedTokenNotice = config.hasSavedToken && !this.savedTokenHash
                ? $t('Your saved Klarna payment method is unavailable. Use one-time checkout; your original saved method will not be replaced.')
                : '';
            this.canSave = Boolean(config.canSave);
            this.selectedToken(this.savedTokenHash);

            this.selectedToken.subscribe(() => this.restartKlarna());

            this.observeBillingAddress();

            this.isChecked.subscribe((method) => {
                if (method === this.getCode()) {
                    this.loadKlarnaForm();
                } else {
                    this.destroyKlarna();
                }
            });

            return this;
        },

        /**
         * afterRender target of the template.
         */
        initializeKlarna: async function () {
            if (this.getCode() === this.isChecked()) {
                await this.loadKlarnaForm();
            }
        },

        observeBillingAddress: function () {
            this.isPlaceOrderActionAllowed(Boolean(quote.billingAddress()));

            quote.billingAddress.subscribe((address) => {
                this.isPlaceOrderActionAllowed(address !== null);
                if (address && this.getCode() === this.isChecked()) {
                    this.loadKlarnaForm();
                }
            });
        },

        observeTotals: function () {
            if (this.totalsSubscription) {
                return;
            }

            this.totalsSubscription = quote.totals.subscribe((totals) => {
                if (!totals || typeof totals.grand_total === 'undefined') {
                    return;
                }

                // A Klarna session is bound to the amount it was created for.
                if (
                    this.getCode() === this.isChecked() &&
                    !this.selectedToken() &&
                    Number(this.initializedAmount) > 0 &&
                    totals.grand_total != this.initializedAmount
                ) {
                    this.loadKlarnaForm();
                }
            });
        },

        loadKlarnaForm: async function () {
            if (this.selectedToken() || !this.isPlaceOrderActionAllowed()) {
                return;
            }

            if (this.loading) {
                this.reloadPending = true;
                return;
            }

            // Selecting the method re-emits the billing address; remounting mid-render breaks the SDK.
            if (this.klarnaComponent && quote.totals()?.grand_total == this.initializedAmount) {
                return;
            }

            const config = this.getPaymentConfig();
            const generation = ++this.loadGeneration;
            const isStale = () => generation !== this.loadGeneration ||
                this.selectedToken() ||
                this.getCode() !== this.isChecked();

            this.loading = true;
            try {
                fullScreenLoader.startLoader();
                this.destroyKlarna(false);
                $('#' + CONTAINER_ID).empty();

                chAdapter.initialize(config);
                const creds = await chSession({ paymentCode: this.getCode() });
                const credentials = creds && creds[chAdapter.credentialsKey];

                if (isStale()) {
                    return;
                }

                if (!credentials) {
                    throw new Error($t('No credentials returned for the Klarna session.'));
                }

                this.paymentPayload.sessionId = credentials[chAdapter.sessionIdKey];

                await chAdapter.initSdk(config, credentials);

                if (isStale()) {
                    return;
                }

                const component = await this.mountKlarnaComponent(config, credentials, generation);

                if (isStale()) {
                    this.destroyHandle(component);
                    return;
                }

                this.klarnaComponent = component;
                this.initializedAmount = quote.totals()['grand_total'];
                this.observeTotals();
            } catch (error) {
                if (generation === this.loadGeneration && !this.selectedToken()) {
                    this.showError(error);
                }
            } finally {
                this.loading = false;
                fullScreenLoader.stopLoader();
                if (this.reloadPending) {
                    this.reloadPending = false;
                    setTimeout(() => this.loadKlarnaForm(), 0);
                }
            }
        },

        /**
         * Klarna is web-component only (<fiserv-klarna-button>). The context already
         * created by chAdapter.initSdk() is handed to the element; wrapping
         * it in a second <fiserv-context> would initialize the session twice.
         */
        mountKlarnaComponent: async function (config, credentials, generation) {
            const buttonConfig = config.buttonConfig || {};
            const container = document.getElementById(CONTAINER_ID);

            if (!window.customElements || !window.customElements.get('fiserv-klarna-button')) {
                throw new Error($t('Klarna is not supported by the loaded payment SDK.'));
            }

            if (!container) {
                throw new Error($t('Klarna button container was not found.'));
            }

            const context = window.fiserv && typeof window.fiserv.context === 'function' ?
                window.fiserv.context() : null;

            if (!context) {
                throw new Error($t('Klarna checkout context is unavailable.'));
            }

            const buttonElement = document.createElement('fiserv-klarna-button');
            const onSuccess = () => this.onKlarnaApprove(generation);
            const onCancel = () => this.onKlarnaCancel();
            const onError = (event) => {
                if (generation === this.loadGeneration) {
                    // SDK v5 toSdkError wraps the provider error in .cause.
                    this.showError(event?.detail?.cause || event?.detail?.error || event?.detail || event);
                }
            };

            buttonElement.id = 'klarna-button';
            // Defaults are resolved server-side in the Klarna config provider.
            buttonElement.setAttribute('theme', buttonConfig.theme);
            buttonElement.setAttribute('shape', buttonConfig.shape);
            buttonElement.setAttribute('logo-alignment', buttonConfig.logoAlignment);
            buttonElement.addEventListener('fiserv-klarna-success', onSuccess);
            buttonElement.addEventListener('fiserv-klarna-cancel', onCancel);
            buttonElement.addEventListener('fiserv-klarna-error', onError);

            if (typeof buttonElement.provideContext === 'function') {
                buttonElement.provideContext(context);
            } else {
                buttonElement.context = context;
            }

            container.replaceChildren(buttonElement);

            return {
                destroy: () => {
                    buttonElement.removeEventListener('fiserv-klarna-success', onSuccess);
                    buttonElement.removeEventListener('fiserv-klarna-cancel', onCancel);
                    buttonElement.removeEventListener('fiserv-klarna-error', onError);
                    buttonElement.remove();
                }
            };
        },

        onKlarnaApprove: function (generation) {
            if (
                generation !== this.loadGeneration ||
                this.selectedToken() ||
                this.getCode() !== this.isChecked() ||
                !this.isPlaceOrderActionAllowed()
            ) {
                return;
            }

            this.placeOrder('parent');
        },

        onKlarnaCancel: function () {
            globalMessageList.addNoticeMessage({
                message: $t('Klarna checkout was cancelled. Please try again.')
            });
        },

        destroyHandle: function (handle) {
            if (handle && typeof handle.destroy === 'function') {
                handle.destroy();
            }
        },

        destroyKlarna: function (invalidate = true) {
            if (invalidate) {
                this.loadGeneration++;
            }
            this.destroyHandle(this.klarnaComponent);
            this.klarnaComponent = null;
            this.initializedAmount = 0.00;
            this.paymentPayload.sessionId = null;
            $('#' + CONTAINER_ID).empty();
        },

        restartKlarna: function () {
            this.destroyKlarna();
            if (this.getCode() === this.isChecked()) {
                this.loadKlarnaForm();
            }
        },

        getPaymentConfig: function () {
            return window.checkoutConfig?.payment?.[this.getCode()] || {};
        },

        showError: function (error) {
            const message = error?.message || error?.errorCode || error?.description ||
                (typeof error === 'string' ? error : '') || $t('Unable to initialize Klarna.');

            console.error('[Klarna]', error);
            globalMessageList.addErrorMessage({
                message: message
            });
            fullScreenLoader.stopLoader();
        },

        /**
         * Saved token: submitted as the vault method with public_hash only, so the vault_* commands
         * (TokenAuth/TokenSale composites) run. Otherwise the Klarna session.
         * @returns {Object}
         */
        getData: function () {
            if (this.selectedToken()) {
                return {
                    method: VAULT_CODE,
                    additional_data: {
                        public_hash: this.selectedToken()
                    }
                };
            }

            return {
                method: this.getCode(),
                additional_data: {
                    payment_session: this.paymentPayload.sessionId,
                    is_active_payment_token_enabler: Boolean(this.canSave && this.savePaymentMethod())
                }
            };
        },

        /**
         * getData() reports the vault code when a saved token is selected; selecting the radio must still
         * set this method on the quote, or isChecked() never matches getCode() and the form stays collapsed.
         */
        selectPaymentMethod: function () {
            selectPaymentMethodAction(Object.assign(this.getData(), { method: this.getCode() }));
            checkoutData.setSelectedPaymentMethod(this.item.method);

            return true;
        },

        getCode: function () {
            return this.code;
        },

        isBillingAddressRequired: function () {
            return true;
        },

        isActive: function () {
            const active = this.getCode() === this.isChecked();

            this.active(active);

            return active;
        }
    });
});
