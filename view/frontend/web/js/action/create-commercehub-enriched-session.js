define(
	[
        'Fiserv_Payments/js/action/create-commercehub-session',
		'Fiserv_Payments/js/model/locale',
		'Magento_Customer/js/model/customer',
		'Magento_Checkout/js/model/quote',
		'mage/translate'
	],
	function (
		session,
		localeModel,
		customer,
		quote,
		$t
	) {
		'use strict';

		function getBaseCurrencyCode(totals)
		{
			return (totals && totals.base_currency_code)
				|| window.checkoutConfig?.quoteData?.base_currency_code
				|| window.checkoutConfig?.totalsData?.base_currency_code
				|| '';
		}

		function getBillingAddress()
		{
			// billing address can be null and is not strictly required for all sessions (only for 3ds)
			if (quote.billingAddress() === null)
			{
				return;
			}

			const bill = quote.billingAddress();

			// same shape as shippingAddress: names at the top level, location under "address"
			let addr = {
				"firstName" : bill.firstname || undefined,
				"lastName" : bill.lastname || undefined,
				"address" : {
					"city" : bill.city || undefined,
					"stateOrProvince" : getRegionCode(bill) || bill.region || undefined,
					"postalCode" : bill.postcode || undefined,
					"country" : bill.countryId || undefined
				}
			};

			if (bill.street && bill.street[0])
			{
				addr.address["street"] = bill.street[0];
			}
			if (bill.street && bill.street[1])
			{
				addr.address["houseNumberOrName"] = bill.street[1];
			}

			return addr;
		}

		function getRegionCode(address)
		{
			if (!address) {
				return undefined;
			}
			const region = address.region;
			if (region && typeof region === 'object') {
				return region.region_code || region.regionCode || region.code || undefined;
			}
			return address.regionCode || address.region_code || undefined;
		}

		function getShippingAddress()
		{
			const ship = quote.shippingAddress();
			if (!ship) {
				return undefined;
			}

			let addr = {
				"firstName" : ship.firstname || undefined,
				"lastName" : ship.lastname || undefined,
				"address" : {
					"city" : ship.city || undefined,
					"stateOrProvince" : getRegionCode(ship),
					"postalCode" : ship.postcode || undefined,
					"country" : ship.countryId || undefined
				}
			};

			if (ship.street && ship.street[0])
			{
				addr.address["street"] = ship.street[0];
			}
			if (ship.street && ship.street[1])
			{
				addr.address["houseNumberOrName"] = ship.street[1];
			}

			return addr;
		}

		function getCustomer()
		{
			let email = customer.isLoggedIn() ? customer.customerData.email : quote.guestEmail;
			let firstName = customer.isLoggedIn() ? customer.customerData.firstname : quote.billingAddress()?.firstname;
			let lastName = customer.isLoggedIn() ? customer.customerData.lastname : quote.billingAddress()?.lastname;
			let id = customer.isLoggedIn() ? customer.customerData.id : "guest";
			return {
				"id" : id,
				"firstName" : firstName,
				"lastName" : lastName,
				"email" : email
			};
		}

		function getAmount()
		{
			const totals = quote.totals();
			// grand_total already reflects all applied discounts, store credit, rewards, and gift cards,
			// so it represents the actual amount to be charged to the credit card.
			let grandTotal = totals ? parseFloat(totals.grand_total) || 0 : 0;
			const currency = getBaseCurrencyCode(totals);


			grandTotal = Math.max(0, Math.round(grandTotal * 100) / 100);
			return {
				"total" : grandTotal,
				"currency" : currency
			};
		}

		function buildPayload()
		{
			let amount = getAmount();
			let customer = getCustomer();
			let billingAddress = getBillingAddress();
			let shippingAddress = getShippingAddress();
			return {
				"amount" : amount,
				"locale" : localeModel.current(),
				"customer" : customer,
				"billingAddress" : billingAddress,
				"shippingAddress" : shippingAddress
			};
		}

		return async function (params) {
			let payload = buildPayload();
			if (params)
			{
				payload = { ...payload, ...params };
			}

			try {
				return await session(payload);
			} catch (error) {
				throw new Error($t('An error occurred while creating Commercehub payment session for APMs.'));
			}
		};
	}
);
