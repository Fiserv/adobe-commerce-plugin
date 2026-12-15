define([
    'jquery',
    'Magento_Payment/js/view/payment/cc-form',
    'Fiserv_Payments/js/ch-adapter',
    'Fiserv_Payments/js/action/create-commercehub-enriched-session',
    'Magento_Checkout/js/model/quote',
    'Magento_Ui/js/model/messageList',
    'Magento_Checkout/js/checkout-data',
    'Magento_Checkout/js/model/full-screen-loader',
    'ko',
    'mage/translate',
    'domReady!'
], function (
    $,
    Component,
    chAdapter,
    commercehubSession,
    quote,
    globalMessageList,
    checkoutData,
    fullScreenLoader,
    ko,
    $t
) {
    'use strict';

    return Component.extend({
        isPlaceOrderActionAllowed: ko.observable(false),
        defaults: {
            template: 'Fiserv_Payments/payment/commercehub/paypal-form',
            code: 'fiserv_paypal',
            payLaterCode: 'fiserv_paypal_paylater',
            // Which button the shopper approved with: 'paypal' | 'paylater'. Decides the method code the order is placed under.
            selectedFunding: 'paypal',
            active: false,
            sortOrder: 20,
            paymentPayload: {
                sessionId: null,
                type: null,
                orderID: null
            },
            additionalData: {},
            paymentMethodName: '[name="payment[method]"',
            credentials: undefined,
            paypalComponent: null,
            vaultEnabler: null,
            initializedAmount: 0.00
        },

        initialize: function () {
            this._super();
            quote.billingAddress.subscribe(function (address) {
                this.isPlaceOrderActionAllowed(address !== null);
            }, this);

            quote.shippingAddress.subscribe(async () => {
                if (this.isChecked() === this.getCode())
                {
                    await this.initchAdapter();
                }
            });
            return this;
        },

        initializePayPal: async function()
        {
            await this.loadPayPalForm();
            this.watchPaymentMethods();
        },

        loadPayPalForm: async function () {
            if (this.isChecked() === this.getCode()) {
                await this.initchAdapter();
            }
        },

        initchAdapter: async function () {
            var self = this;
            var config = (window.checkoutConfig && window.checkoutConfig.payment) ? window.checkoutConfig.payment[self.getCode()] : {};
            fullScreenLoader.startLoader();
            try {
                if (!window.fiserv || typeof window.fiserv.components.paypal !== 'function') {
                    globalMessageList.addErrorMessage({ message: $t('Fiserv SDK is not loaded. Please check your network and configuration.') });
                    console.error('[PayPal] Fiserv SDK not loaded or window.fiserv.components.paypal not available');
                    return;
                }

                chAdapter.initialize(config);
                var credsResponse, creds;

                credsResponse = await commercehubSession({ paymentCode: this.getCode() });
                creds = credsResponse && credsResponse[chAdapter.credentialsKey];
                if (!creds) {
                    throw new Error($t('No credentials returned from PayPal session'));
                }

                const sessionIntent = (credsResponse.session_intent || 'AUTHORIZE').toLowerCase();

                self.paymentPayload.sessionId = creds[chAdapter.sessionIdKey];
                await chAdapter.initSdk(config, creds);
                const shippingAddress = this.getMapShippingAddress(this.getShippingAddress());
                const paypalComponentConfig = {
                    intent: sessionIntent,
                    shippingAddress: shippingAddress,
                };
                const paypalComponent = await chAdapter.loadPayPalComponent(paypalComponentConfig);
                this.paypalComponent = paypalComponent;
                const buttonsConfig = config.buttonConfig;
                await this.renderPayPalButtons(buttonsConfig);
                this.initializedAmount = quote.totals()['grand_total'];
                this.observeTotals();
            } catch (error) {
                globalMessageList.addErrorMessage({ message: $t('PayPal credentials error: ') + (error.message || error) });
                console.error('[PayPal] Error in initchAdapter:', error);
            } finally {
                fullScreenLoader.stopLoader();
            }
        },

        /**
         * Renders PayPal and Venmo buttons
         * @param {Object} buttonsConfig - ButtonsConfig object (see Fiserv docs)
         * @returns {Promise}
         */
        async renderPayPalButtons(buttonsConfig) {
            for (const containerId of ['paypal-button-container', 'paypal-paylater-button-container']) {
                this.clearButtonContainer(containerId);
            }

            if (!this.paypalComponent || typeof this.paypalComponent.buttons !== 'function') {
                return;
            }

            const buttonsConfigData = (buttonsConfig && buttonsConfig.data) || {};
            const customerConfirmation = typeof buttonsConfigData.customerConfirmation === 'string' ? buttonsConfigData.customerConfirmation : 'REVIEW_AND_PAY';

            // Regular PayPal and Pay Later are enabled and render independently
            let paypalRendered = false;
            if (this.isPayPalActive()) {
                paypalRendered = await this.renderButton('paypal', 'paypal-button-container', () => {
                    const paypalButton = (buttonsConfigData.buttons && buttonsConfigData.buttons.paypal) || {};
                    return {
                        enableVaulting: buttonsConfigData.vaulting !== undefined ? buttonsConfigData.vaulting : false,
                        customerConfirmation: customerConfirmation,
                        buttons: {
                            paypal: {
                                parentElementId: paypalButton.parentElementId || 'paypal-button-container',
                                color: paypalButton.color || 'gold',
                                shape: paypalButton.shape || 'rect',
                                label: paypalButton.label || 'paypal'
                            }
                        }
                    };
                });
            }

            // Pay Later is its own buttons() call so approval can be told apart from regular PayPal
            let payLaterRendered = false;
            if (this.isPayLaterActive()) {
                payLaterRendered = await this.renderButton('paylater', 'paypal-paylater-button-container', () => {
                    const config = (window.checkoutConfig && window.checkoutConfig.payment) ? window.checkoutConfig.payment[this.getCode()] : {};
                    const payLaterButtonConfig = (config && config.payLaterButtonConfig) || {};
                    return {
                        enableVaulting: false,
                        customerConfirmation: customerConfirmation,
                        buttons: {
                            paylater: {
                                parentElementId: payLaterButtonConfig.parentElementId || 'paypal-paylater-button-container',
                                color: payLaterButtonConfig.color || 'gold',
                                shape: payLaterButtonConfig.shape || 'rect'
                            }
                        }
                    };
                });
            }

            if (!paypalRendered && !payLaterRendered) {
                this.showError($t('PayPal is currently unavailable. Please choose another payment method.'));
            }
        },

        renderButton: async function (funding, containerId, buildData) {
            try {
                await this.paypalComponent.buttons({
                    data: buildData(),
                    hooks: this.getButtonHooks(funding)
                });
                return true;
            } catch (error) {
                console.error(`[PayPal] Error rendering ${funding} button:`, error);
                this.clearButtonContainer(containerId);
                return false;
            }
        },

        clearButtonContainer: function (containerId) {
            const container = document.querySelector('#' + containerId);
            if (container) {
                while (container.children.length > 0) {
                    container.removeChild(container.lastChild);
                }
            }
        },

        /**
         * Hooks for one button; records which button was approved so the order is placed under the matching method.
         * @param {String} funding - 'paypal' or 'paylater'
         * @returns {Object}
         */
        getButtonHooks: function (funding) {
            return {
                onApprove: async (data, actions) => {
                    console.log('on Approve called', data);
                    var email = '';
                    try {
                        if (window.checkoutConfig && window.checkoutConfig.isCustomerLoggedIn && window.checkoutConfig.customerData && window.checkoutConfig.customerData.email) {
                            email = window.checkoutConfig.customerData.email;
                        } else if (quote && quote.guestEmail) {
                            email = quote.guestEmail;
                        }
                        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                            email = '';
                        }
                    } catch (error) {
                        email = '';
                    }
                    this.selectedFunding = funding;
                    this.additionalData.paypal_order_id = data.orderId;
                    this.additionalData.email = email;
                    // Use inherited placeOrder method to trigger Magento's default flow
                    this.placeOrder('parent');
                },
                onCancel: () => {
                    console.log('on cancel called');
                },
                onError: error => {
                    console.error('Error during PayPal checkout');
                }
            };
        },

        isPayPalActive: function () {
            var config = window.checkoutConfig && window.checkoutConfig.payment ?
                window.checkoutConfig.payment[this.getCode()] :
                undefined;
            return !!(config && config.isActive);
        },

        isPayLaterActive: function () {
            var config = window.checkoutConfig && window.checkoutConfig.payment ?
                window.checkoutConfig.payment[this.payLaterCode] :
                undefined;
            return !!(config && config.isActive);
        },

        observeTotals: function ()
        {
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

        getData: function () {
            var data = {
                method: this.selectedFunding === 'paylater' && this.isPayLaterActive() ? this.payLaterCode : this.getCode(),
                additional_data: this.additionalData || {}
            };
            if (this.paymentPayload && this.paymentPayload.sessionId) {
                data.additional_data.payment_session = this.paymentPayload.sessionId;
            }
            return data;
        },

        /**
         * Check if payment is active
         *
         * @returns {Boolean}
         */
        isActive: function () {
            let active = this.getCode() === this.isChecked();
            this.active(active);
            return active;
        },

        getCode: function () {
            return this.code;
        },

        /**
         * Show error message
         *
         * @param {String} errorMessage
         * @private
         */
        showError: function (errorMessage) {
            globalMessageList.addErrorMessage({
                message: errorMessage
            });
        },

        getShippingAddress: function () {
            let shippingAddress = quote.shippingAddress();
            if (!shippingAddress) {
                shippingAddress = checkoutData.getShippingAddressFromData() ;
            }
            return shippingAddress;
        },

        getMapShippingAddress: function (address) {
            if (!address) {
                return undefined;
            }
            if (!address.street || !address.firstname || !address.lastname) {
                console.warn('Shipping address is incomplete:', address);
                return undefined;
            }
            let streetArr = Array.isArray(address.street)
                ? address.street
                : Object.values(address.street);
            const mappedAddress = {
                street: streetArr[0] || undefined,
                city: address.city || undefined,
                stateOrProvince: address.region || undefined,
                postalCode: address.postcode || undefined,
                country: address.countryId || undefined
            };
            return {
                firstName: address.firstname || undefined,
                lastName: address.lastname || undefined,
                address: mappedAddress
            };
        },

        /**
         * Set list of observable attributes
         *
         * @returns {exports.initObservable}
         */
        initObservable: function () {
            this._super()
                .observe(['active']);
            return this;
        },

        watchPaymentMethods: function(element) {
            let self = this;
            $(self.paymentMethodName).on("click", function() {
                let selected = $(this).attr("id");
                if (selected === self.getCode()) {
                    self.loadPayPalForm();
                } else {
                    // Clear PayPal button container if another payment method is selected
                    $('#paypal-button-container').empty();
                    $('#paypal-paylater-button-container').empty();
                }
            });
        },

        refreshBillingAddress: function () {
            if (this.isAchActive() && quote.billingAddress()) {
                shpfUtils.setBillingAddress(quote.billingAddress());
                this.initAchIframe();
            }
        }
    });
});
