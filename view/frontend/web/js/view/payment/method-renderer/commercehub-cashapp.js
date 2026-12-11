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

    const CONTAINER_ID = 'cashapp-button-container';
    const VAULT_CODE = 'fiserv_cashapp_vault';

    return Component.extend({
        defaults: {
            template: 'Fiserv_Payments/payment/commercehub/cashapp-form',
            code: 'fiserv_cashapp',
            paymentPayload: {
                sessionId: null
            },
            isPlaceOrderActionAllowed: ko.observable(false),
            initializedAmount: 0.00,
            cashAppComponent: null,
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
                'savePaymentMethod',
                'currencyError'
            ]);

            return this;
        },

        initialize: function () {
            this._super();

            const config = this.getPaymentConfig();

            this.savedTokenHash = config.savedTokenHash || '';
            this.savedTokenNotice = config.hasSavedToken && !this.savedTokenHash
                ? $t('Your saved Cash App Pay method is unavailable. Use one-time checkout; your original saved method will not be replaced.')
                : '';
            this.canSave = Boolean(config.canSave);
            this.selectedToken(this.savedTokenHash);
            this.currencyError(this.getCurrencyError());

            this.selectedToken.subscribe(() => this.restartCashApp());

            this.observeBillingAddress();

            this.isChecked.subscribe((method) => {
                if (method === this.getCode()) {
                    if (this.rejectUnsupportedCurrency()) {
                        selectPaymentMethodAction(null);
                        checkoutData.setSelectedPaymentMethod(null);
                        return;
                    }
                    this.loadCashAppForm();
                } else {
                    this.destroyCashApp();
                }
            });

            return this;
        },

        /**
         * afterRender target of the template.
         */
        initializeCashApp: async function () {
            if (this.getCode() === this.isChecked()) {
                await this.loadCashAppForm();
            }
        },

        observeBillingAddress: function () {
            this.isPlaceOrderActionAllowed(Boolean(quote.billingAddress()));

            quote.billingAddress.subscribe((address) => {
                this.isPlaceOrderActionAllowed(address !== null);
                if (address && this.getCode() === this.isChecked()) {
                    this.loadCashAppForm();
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

                // A Cash App session is bound to the amount it was created for.
                if (
                    this.getCode() === this.isChecked() &&
                    !this.selectedToken() &&
                    Number(this.initializedAmount) > 0 &&
                    totals.grand_total != this.initializedAmount
                ) {
                    this.loadCashAppForm();
                }
            });
        },

        loadCashAppForm: async function () {
            // Cash App Pay is USD only; don't create a session the gateway will reject.
            this.currencyError(this.getCurrencyError());
            if (this.currencyError() || this.selectedToken() || !this.isPlaceOrderActionAllowed()) {
                return;
            }

            if (this.loading) {
                this.reloadPending = true;
                return;
            }

            // Selecting the method re-emits the billing address; remounting mid-render breaks pay.js.
            if (this.cashAppComponent && quote.totals()?.grand_total == this.initializedAmount) {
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
                this.destroyCashApp(false);
                $('#' + CONTAINER_ID).empty();

                chAdapter.initialize(config);
                const creds = await chSession({ paymentCode: this.getCode() });
                const credentials = creds && creds[chAdapter.credentialsKey];

                if (isStale()) {
                    return;
                }

                if (!credentials) {
                    throw new Error($t('No credentials returned for the Cash App session.'));
                }

                this.paymentPayload.sessionId = credentials[chAdapter.sessionIdKey];

                await chAdapter.initSdk(config, credentials);

                if (isStale()) {
                    return;
                }

                const component = await this.mountCashAppComponent(config, credentials, generation);

                if (isStale()) {
                    this.destroyHandle(component);
                    return;
                }

                this.cashAppComponent = component;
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
                    setTimeout(() => this.loadCashAppForm(), 0);
                }
            }
        },

        /**
         * Cash App is web-component only (<fiserv-cashapp-button>). The context already
         * created by chAdapter.initSdk() is handed to the element, as Klarna does; wrapping
         * it in a second <fiserv-context> would initialize the session twice.
         */
        mountCashAppComponent: async function (config, credentials, generation) {
            const buttonConfig = config.buttonConfig || {};
            const container = document.getElementById(CONTAINER_ID);

            if (!window.customElements || !window.customElements.get('fiserv-cashapp-button')) {
                throw new Error($t('Cash App is not supported by the loaded payment SDK.'));
            }

            if (!container) {
                throw new Error($t('Cash App button container was not found.'));
            }

            const context = window.fiserv && typeof window.fiserv.context === 'function' ?
                window.fiserv.context() : null;

            if (!context) {
                throw new Error($t('Cash App checkout context is unavailable.'));
            }

            const buttonElement = document.createElement('fiserv-cashapp-button');
            const onSuccess = () => this.onCashAppApprove(generation);
            const onCancel = () => this.onCashAppCancel();
            const onError = (event) => {
                if (generation === this.loadGeneration) {
                    this.showError(event?.detail?.error || event?.detail || event);
                }
            };

            buttonElement.id = 'cashapp-button';
            // Defaults are resolved server-side in Gateway\Config\CashApp\Config.
            buttonElement.setAttribute('theme', buttonConfig.theme);
            buttonElement.setAttribute('shape', buttonConfig.shape);
            buttonElement.setAttribute('size', buttonConfig.size);
            buttonElement.setAttribute('width', buttonConfig.width);
            buttonElement.addEventListener('fiserv-cashapp-success', onSuccess);
            buttonElement.addEventListener('fiserv-cashapp-cancel', onCancel);
            buttonElement.addEventListener('fiserv-cashapp-error', onError);

            if (typeof buttonElement.provideContext === 'function') {
                buttonElement.provideContext(context);
            } else {
                buttonElement.context = context;
            }

            container.replaceChildren(buttonElement);

            return {
                destroy: () => {
                    buttonElement.removeEventListener('fiserv-cashapp-success', onSuccess);
                    buttonElement.removeEventListener('fiserv-cashapp-cancel', onCancel);
                    buttonElement.removeEventListener('fiserv-cashapp-error', onError);
                    buttonElement.remove();
                }
            };
        },

        onCashAppApprove: function (generation) {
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

        onCashAppCancel: function () {
            globalMessageList.addNoticeMessage({
                message: $t('Cash App checkout was cancelled. Please try again.')
            });
        },

        destroyHandle: function (handle) {
            if (handle && typeof handle.destroy === 'function') {
                handle.destroy();
            }
        },

        destroyCashApp: function (invalidate = true) {
            if (invalidate) {
                this.loadGeneration++;
            }
            this.destroyHandle(this.cashAppComponent);
            this.cashAppComponent = null;
            this.initializedAmount = 0.00;
            this.paymentPayload.sessionId = null;
            $('#' + CONTAINER_ID).empty();
        },

        restartCashApp: function () {
            this.destroyCashApp();
            if (this.getCode() === this.isChecked()) {
                this.loadCashAppForm();
            }
        },

        /**
         * The session is created in the base currency and the charge is sent in the quote currency,
         * so both must be USD. Unknown codes are left to the server-side CurrencyValidator.
         * @returns {string}
         */
        getCurrencyError: function () {
            const allowed = this.getPaymentConfig().allowedCurrency || 'USD';
            const totals = quote.totals() || {};
            const quoteData = window.checkoutConfig?.quoteData || {};
            const currencies = [
                totals.quote_currency_code || quoteData.quote_currency_code,
                totals.base_currency_code || quoteData.base_currency_code
            ].filter(Boolean);

            if (currencies.some((code) => String(code).toUpperCase() !== allowed)) {
                return $t('Cash App Pay can only be processed in USD. Please change your currency to USD or choose another payment method.');
            }

            return '';
        },

        /**
         * Shows the currency error and reports whether Cash App must not be selected.
         * @returns {boolean}
         */
        rejectUnsupportedCurrency: function () {
            this.currencyError(this.getCurrencyError());
            if (!this.currencyError()) {
                return false;
            }

            globalMessageList.addErrorMessage({
                message: this.currencyError()
            });

            return true;
        },

        getPaymentConfig: function () {
            return window.checkoutConfig?.payment?.[this.getCode()] || {};
        },

        showError: function (error) {
            const message = error?.message || error?.errorCode || error?.description ||
                (typeof error === 'string' ? error : '') || $t('Unable to initialize Cash App Pay.');

            console.error('[Cash App]', error);
            globalMessageList.addErrorMessage({
                message: message
            });
            fullScreenLoader.stopLoader();
        },

        /**
         * Saved token: submitted as the vault method with public_hash only, so the vault_* commands
         * (TokenAuth/TokenSale composites) run. Otherwise the Cash App session.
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
            // Returning false makes the click binding preventDefault, so the radio reverts and the form never opens.
            if (this.rejectUnsupportedCurrency()) {
                return false;
            }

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
