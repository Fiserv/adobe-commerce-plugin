define(
	[
		'uiComponent',
		'Magento_Checkout/js/model/payment/renderer-list',
	],
	function (
		Component,
		rendererList,
	) {
		'use strict';

		let config = (window.checkoutConfig && window.checkoutConfig.payment) ? window.checkoutConfig.payment : {};
		let paypalCode = 'fiserv_paypal';
		let payLaterCode = 'fiserv_paypal_paylater';
		let isPayPalActive = Boolean(config[paypalCode] && config[paypalCode].isActive);
		let isPayLaterActive = Boolean(config[payLaterCode] && config[payLaterCode].isActive);

		// Pay Later has no renderer of its own: the PayPal renderer shows whichever of the two buttons are enabled
		if (isPayPalActive || isPayLaterActive) {
			rendererList.push({
				type: paypalCode,
				component: 'Fiserv_Payments/js/view/payment/method-renderer/commercehub-paypal',
			});
		}

		/** Add view logic here if needed */
        	return Component.extend({});
	}
);
