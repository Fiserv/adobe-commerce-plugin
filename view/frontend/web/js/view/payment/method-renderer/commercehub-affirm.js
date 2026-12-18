define([
	'jquery',
	'Magento_Payment/js/view/payment/cc-form',
	'Magento_Ui/js/model/messageList',
	'Magento_Checkout/js/model/full-screen-loader',
	'Fiserv_Payments/js/ch-adapter',
	'Fiserv_Payments/js/action/create-commercehub-affirm-session',
	'Fiserv_Payments/js/model/locale-observer',
	'Magento_Checkout/js/model/quote',
	'Magento_Checkout/js/checkout-data',
	'Magento_Checkout/js/action/select-payment-method',
	'ko',
	'mage/translate',
], function (
	$,
	Component,
	globalMessageList,
	fullScreenLoader,
	chAdapter,
	chSession,
	localeObserver,
	quote,
	checkoutData,
	selectPaymentMethodAction,
	ko,
	$t,
) {
	'use strict';

	// Shared across renderer instances: Magento re-creates renderers when the payment method list refreshes,
	// and overlapping renders would each append an Affirm button.
	const affirmInitState = { isInitializing: false };

	return Component.extend({
		defaults: {
			template: 'Fiserv_Payments/payment/commercehub/affirm-form',
			code: 'fiserv_affirm',
			virtualCardCode: 'fiserv_affirm_virtual_card',
			additionalData: {},
			paymentPayload: {
				sessionId: undefined,
				orderId: undefined,
				type: 'affirm',
				publicKeyHash: undefined,
			},
			isPlaceOrderActionAllowed: ko.observable(false),
			canDisplayAffirm: ko.observable(false),
			initializedAmount: 0,
			reloadOnRender: false,
			reloadTimer: undefined,
			lastBillingAddressKey: '',
			lastShippingAddressKey: '',
			hasTotalsObserver: false,
			localeSubscription: null,
		},

		initialize() {
			this._super();
			this.affirmSubscriptions = [];
			this.observeBillingAddress();
			this.observeShippingAddress();
			this.observeTotals();
			this.observeLocale();
			this.updateAffirmAvailability();

			return this;
		},

		afterRenderInit() {
			const config = globalThis.checkoutConfig && globalThis.checkoutConfig.payment ?
				globalThis.checkoutConfig.payment[this.getCode()] :
				undefined;

			if (config && config.initializedAmount) {
				const totals = quote.totals && quote.totals();
				const grandTotal = totals ? totals.grand_total : undefined;

				if (grandTotal && config.initializedAmount !== grandTotal) {
					config.initializedAmount = undefined;
					this.reloadOnRender = true;
				}
			}

			this.watchPaymentMethods();

			if (this.getCode() === this.isChecked() && this.canDisplayAffirm()) {
				this.reloadOnRender = false;
				this.loadAffirmForm();
			}
		},

		observeBillingAddress() {
			this.affirmSubscriptions.push(quote.billingAddress.subscribe((address) => {
				this.isPlaceOrderActionAllowed(Boolean(address));

				const currentKey = this.getBillingAddressKey(address);

				if (currentKey !== this.lastBillingAddressKey) {
					this.lastBillingAddressKey = currentKey;
					this.scheduleAffirmReload();
				}
			}));
		},

		observeShippingAddress() {
			if (!quote.shippingAddress || !quote.shippingAddress.subscribe) {
				return;
			}

			this.affirmSubscriptions.push(quote.shippingAddress.subscribe((address) => {
				this.updateAffirmAvailability();
				const currentKey = this.getBillingAddressKey(address);

				if (currentKey && currentKey !== this.lastShippingAddressKey) {
					this.lastShippingAddressKey = currentKey;
					this.scheduleAffirmReload();
				}
			}));
		},

		observeTotals() {
			if (this.hasTotalsObserver || !quote.totals || !quote.totals.subscribe) {
				return;
			}

			this.hasTotalsObserver = true;
			this.affirmSubscriptions.push(quote.totals.subscribe((totals) => {
				if (!totals) {
					return;
				}

				this.updateAffirmAvailability();

				const grandTotal = totals.grand_total;

				if (
					this.getCode() === this.isChecked() &&
					this.initializedAmount > 0 &&
					grandTotal &&
					grandTotal !== this.initializedAmount
				) {
					location.reload();
				}
			}));
		},

		getBillingAddressKey(address) {
			if (!address) {
				return '';
			}

			const street = Array.isArray(address.street) ?
				address.street.join(' ') :
				(address.street || '');

			return [
				address.firstname,
				address.lastname,
				street,
				address.city,
				address.region_id,
				address.region,
				address.postcode,
				address.countryId,
				address.telephone,
			].filter(Boolean).join('|');
		},

		/**
		 * The vendor SDK decides button text/translation based on the locale from the payment session
		 */
		observeLocale() {
			localeObserver.observe(this, () => {
				this.loadAffirmForm();
			});
		},

		disposeSubscriptions() {
			this._super();
			for (const subscription of this.affirmSubscriptions) {
				subscription.dispose();
			}

			this.affirmSubscriptions = [];

			if (this.localeSubscription) {
				this.localeSubscription.dispose();
				this.localeSubscription = undefined;
			}

			clearTimeout(this.reloadTimer);
			this.reloadTimer = undefined;
			$(document).off('click.fiservAffirm');
		},

		scheduleAffirmReload() {
			if (this.getCode() !== this.isChecked() || !this.canDisplayAffirm()) {
				return;
			}

			if (this.reloadTimer) {
				clearTimeout(this.reloadTimer);
			}

			this.reloadTimer = setTimeout(() => {
				this.reloadTimer = undefined;
				this.initializeAffirm();
			}, 300);
		},

		async initializeAffirm() {
			if (!this.canDisplayAffirm() || affirmInitState.isInitializing) {
				return;
			}

			const config = globalThis.checkoutConfig && globalThis.checkoutConfig.payment ?
				globalThis.checkoutConfig.payment[this.getCode()] :
				undefined;

			if (!config) {
				return;
			}

			affirmInitState.isInitializing = true;
			fullScreenLoader.startLoader();

			try {
				$('#affirm-button-container').empty();
				const creds = await chSession({ merchantName: config.storeName, paymentCode: this.getCode() });

				if (!creds || !creds.ch_credentials) {
					throw new Error($t('No credentials returned from backend'));
				}

				this.paymentPayload.sessionId = creds.ch_credentials.sessionId;
				await chAdapter.initSdk(config, creds.ch_credentials);

				const buttonStyle = config.affirmButtonColor || config.affirmButtonStyle || 'default';

				this.mountAffirmButton(buttonStyle);

				const totals = quote.totals && quote.totals();
				const grandTotal = totals ? totals.grand_total : undefined;

				this.initializedAmount = grandTotal;
				config.initializedAmount = grandTotal;
			} catch (error) {
				globalMessageList.addErrorMessage({
					message: $t('Error during Affirm checkout')
				});
			} finally {
				affirmInitState.isInitializing = false;
				fullScreenLoader.stopLoader();
			}
		},

		/**
		 * SDK v5 removed components.affirm; Affirm is web-component only (<fiserv-affirm-button>).
		 * The context already created by chAdapter.initSdk() is handed to the element; the
		 * checkout intent comes from the session.
		 */
		mountAffirmButton(buttonStyle) {
			const container = document.querySelector('#affirm-button-container');

			if (!globalThis.customElements || !globalThis.customElements.get('fiserv-affirm-button')) {
				throw new Error($t('Affirm is not supported by the loaded payment SDK.'));
			}

			if (!container) {
				throw new Error($t('Affirm button container was not found.'));
			}

			const context = globalThis.fiserv && typeof globalThis.fiserv.context === 'function' ?
				globalThis.fiserv.context() :
				undefined;

			if (!context) {
				throw new Error($t('Affirm checkout context is unavailable.'));
			}

			const buttonElement = document.createElement('fiserv-affirm-button');

			buttonElement.setAttribute('color', buttonStyle);
			// The success detail is Affirm's own result ({checkout_token, created}).
			buttonElement.addEventListener('fiserv-affirm-success', (event) => {
				const data = event.detail || {};

				this.additionalData.paypal_order_id = data.checkout_token;
				this.additionalData.email = this.getCustomerEmail();
				this.placeOrder('parent');
			});
			buttonElement.addEventListener('fiserv-affirm-error', () => {
				globalMessageList.addErrorMessage({
					message: $t('Error during Affirm checkout')
				});
			});
			buttonElement.provideContext(context);
			container.replaceChildren(buttonElement);
		},

		getCustomerEmail() {
			try {
				if (
					globalThis.checkoutConfig &&
					globalThis.checkoutConfig.isCustomerLoggedIn &&
					globalThis.checkoutConfig.customerData &&
					globalThis.checkoutConfig.customerData.email
				) {
					return this.isValidEmail(globalThis.checkoutConfig.customerData.email) ?
						globalThis.checkoutConfig.customerData.email :
						'';
				}

				if (quote && quote.guestEmail) {
					return this.isValidEmail(quote.guestEmail) ? quote.guestEmail : '';
				}
			} catch {
				return '';
			}

			return '';
		},

		isValidEmail(email) {
			if (typeof email !== 'string' || email.length < 3 || /\s/.test(email)) {
				return false;
			}

			const atIndex = email.indexOf('@');
			const dotIndex = email.lastIndexOf('.');

			return atIndex > 0 && dotIndex > atIndex + 1 && dotIndex < email.length - 1;
		},

		loadAffirmForm() {
			if (this.getCode() !== this.isChecked() || !this.canDisplayAffirm()) {
				return;
			}

			this.initializeAffirm();
		},

		watchPaymentMethods() {
			const selector = '[name="payment[method]"]';

			$(document).off('click.fiservAffirm', selector).on('click.fiservAffirm', selector, (event) => {
				if (event.currentTarget.id !== this.getCode()) {
					return;
				}

				this.reloadOnRender = false;
				this.loadAffirmForm();
			});
		},

		isVirtualQuote() {
			if (typeof quote.isVirtual === 'function') {
				return Boolean(quote.isVirtual());
			}

			if (quote.isVirtual !== undefined) {
				return Boolean(quote.isVirtual);
			}

			if (globalThis.checkoutConfig && globalThis.checkoutConfig.quoteData) {
				return Boolean(globalThis.checkoutConfig.quoteData.is_virtual);
			}

			return false;
		},

		getShippingAddress() {
			let shippingAddress = quote.shippingAddress();

			if (!shippingAddress) {
				shippingAddress = checkoutData.getShippingAddressFromData();
			}

			return shippingAddress;
		},

		hasAvailableShippingAddress() {
			return Boolean(this.getBillingAddressKey(this.getShippingAddress()));
		},

		updateAffirmAvailability() {
			const shouldDisplay = !this.isVirtualQuote() &&
				this.hasAvailableShippingAddress() &&
				this.meetsVirtualCardMinimumTotal();

			this.canDisplayAffirm(shouldDisplay);

			if (!shouldDisplay) {
				this.isPlaceOrderActionAllowed(false);
				$('#affirm-button-container').empty();
			}
		},

		getVirtualCardConfig() {
			return globalThis.checkoutConfig.payment[this.virtualCardCode];
		},

		/**
		 * When Virtual Card is enabled, Affirm is only offered at or above its minimum order total.
		 */
		meetsVirtualCardMinimumTotal() {
			const config = this.getVirtualCardConfig();

			return !config.isActive || quote.totals().base_grand_total >= config.minOrderTotal;
		},

		/**
		 * Affirm Virtual Card has no renderer of its own: the shopper uses the Affirm button, and the
		 * order is placed under the Virtual Card method when it is enabled for the store.
		 */
		getPlaceOrderMethodCode() {
			const config = this.getVirtualCardConfig();

			return config && config.isActive ? this.virtualCardCode : this.getCode();
		},

		getData() {
			const data = {
				method: this.getPlaceOrderMethodCode(),
				additional_data: this.additionalData || {},
			};

			if (this.paymentPayload && this.paymentPayload.sessionId) {
				data.additional_data.payment_session = this.paymentPayload.sessionId;
			}

			return data;
		},

		selectPaymentMethod() {
			selectPaymentMethodAction(Object.assign(this.getData(), { method: this.getCode() }));
			checkoutData.setSelectedPaymentMethod(this.item.method);

			return true;
		},

		getCode() {
			return this.code;
		},

		showPrivacyStatement() {
			const config = globalThis.checkoutConfig && globalThis.checkoutConfig.payment ?
				globalThis.checkoutConfig.payment[this.getCode()] :
				undefined;

			return config && config.show_privacy_statement;
		},

		isBillingAddressRequired() {
			return true;
		},

		isActive() {
			const active = this.getCode() === this.isChecked();

			this.active(active);

			return active;
		},
	});
});
