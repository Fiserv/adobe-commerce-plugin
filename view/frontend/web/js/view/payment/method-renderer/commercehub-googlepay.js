define([
    'jquery',
    'Magento_Payment/js/view/payment/cc-form',
    'Magento_Ui/js/model/messageList',
    'Magento_Checkout/js/model/full-screen-loader',
    'Fiserv_Payments/js/ch-adapter',
    'Fiserv_Payments/js/action/create-commercehub-enriched-session',
    'Fiserv_Payments/js/model/locale-observer',
    'Magento_Checkout/js/model/quote',
    'ko',
    'mage/translate'
], function (
    $,
    Component,
    globalMessageList,
    fullScreenLoader,
    chAdapter,
    chSession,
    localeObserver,
    quote,
    ko,
    $t
) {

    return Component.extend({
        defaults: {
            template: 'Fiserv_Payments/payment/commercehub/googlepay-form',
            code: 'fiserv_googlepay',
            additionalData: {},
            paymentPayload: {
                sessionId: null,
                type: 'googlepay',
                publicKeyHash: null
            },
            isPlaceOrderActionAllowed: ko.observable(false),
            initializedAmount: 0.00,
            googlepayComponent: null,
            googlepayInitialized: false,
            localeSubscription: null
        },

        initialize: async function () {
            this._super();
            this.observeBillingAddress();
            this.observeLocale();
            return this;
        },

        initializeGooglePay: async function () {
            if (this.getCode() === this.isChecked()) {
                await this.loadGooglePayForm();
            }
            this.watchPaymentMethods();
        },

        observeBillingAddress: function () {
            quote.billingAddress.subscribe((address) => {
                this.isPlaceOrderActionAllowed(address !== null);
            });
        },

        observeTotals: function () {
            quote.totals.subscribe((totals) => {
                if (
                    this.getCode() === this.isChecked() &&
                    this.initializedAmount &&
                    this.initializedAmount > 0.00 &&
                    totals &&
                    totals['grand_total'] &&
                    totals['grand_total'] != this.initializedAmount
                ) {
                    location.reload();
                }
            });
        },


        /**
         * The vendor SDK decides button text/translation based on the locale from the payment session
         */
        observeLocale: function () {
            localeObserver.observe(this, () => {
                this.googlepayInitialized = false;
                this.loadGooglePayForm();
            });
        },

        loadGooglePayForm: async function () {
            const config = this.getPaymentConfig();

            try {
                if (this.googlepayInitialized && this.paymentPayload.sessionId) {
                    return;
                }

                fullScreenLoader.startLoader();
                $('#googlepay-button-container').empty();

                const creds = await chSession({merchantName: config.storeName, paymentCode: this.getCode()});
                if (!creds?.ch_credentials) {
                    throw new Error($t('Error creating payment session'));
                }

                this.paymentPayload.sessionId = creds.ch_credentials.sessionId;
                await chAdapter.initSdk(config, creds.ch_credentials);

                await this.mountGooglePayComponent(config);
                this.initializedAmount = quote.totals()['grand_total'];
                this.observeTotals();

            } catch (error) {
                this.showError($t('Google Pay error: ') + (error?.message || error));
            } finally {
                fullScreenLoader.stopLoader();
            }
        },

        /**
         * SDK v5 removed components.googlePay; Google Pay is web-component only (<fiserv-google-pay-button>).
         * The context already created by chAdapter.initSdk() is handed to the element.
         */
        mountGooglePayComponent: function (config) {
            const buttonColor = config.googlepayButtonStyle ?? 'black';
            const buttonType = config.googlepayButtonType ?? 'buy';
            // find the empty .html container defined in googlepay-form.hmtl
            const container = document.querySelector('#googlepay-button-container');

            // Checks if SDK loads and registers the googlepay tag (fiserv-google-pay-button)
            if (!globalThis.customElements || !globalThis.customElements.get('fiserv-google-pay-button')) {
                throw new Error($t('Google Pay is not supported by the loaded payment SDK.'));
            }

            //checks to see if .html googlepay-button-container is on the page
            if (!container) {
                throw new Error($t('Google Pay button container was not found.'));
            }

            // Get the checkout context from the SDK
            const context = globalThis.fiserv && typeof globalThis.fiserv.context === 'function' ?
                globalThis.fiserv.context() :
                undefined;

            if (!context) {
                throw new Error($t('Google Pay checkout context is unavailable.'));
            }

            // create google-pay button element in memory
            const buttonElement = document.createElement('fiserv-google-pay-button'); //browser will render the Google Pay button as a web component

            buttonElement.setAttribute('color', buttonColor);
            buttonElement.setAttribute('type', buttonType);

            // The success event carries no detail; the session already holds the wallet data.
            buttonElement.addEventListener('fiserv-google-pay-success', () => {
                this.onGooglePaySuccess(null, {paymentMethod: 'GOOGLE_PAY'}); //saves sessionId and places the magento order
            });
            buttonElement.addEventListener('fiserv-google-pay-error', () => {
                this.showError($t('Error during Google Pay checkout'));
            });

            //we give the session/comtext to the button
            buttonElement.provideContext(context);

            //place the new google-pay button-tag into the container
            container.replaceChildren(buttonElement);

            this.googlepayComponent = buttonElement;
            this.googlepayInitialized = true;
        },

        getPaymentConfig: function () {
            return window.checkoutConfig.payment[this.getCode()];
        },

        showError: function (message) {
            globalMessageList.addErrorMessage({message: message});
        },

        watchPaymentMethods: function () {
            $('[name="payment[method]"]').on('click', (event) => {
                this.googlepayInitialized = false;
                if (event.currentTarget.id === this.getCode()) {
                    this.loadGooglePayForm();
                }
            });
        },

        onGooglePaySuccess: function (details, data) {
            this.additionalData = {
                payment_source: data?.paymentMethod || 'googlepay',
                payment_session: this.paymentPayload.sessionId
            };
            this.placeOrder('parent');
        },

        getData: function () {
            return {
                method: this.getCode(),
                additional_data: {
                    payment_source: this.additionalData.payment_source,
                    payment_session: this.additionalData.payment_session
                }
            };
        },

        getCode: function () {
            return this.code;
        },

        showPrivacyStatement: function () {
            return this.getPaymentConfig()?.show_privacy_statement;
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

