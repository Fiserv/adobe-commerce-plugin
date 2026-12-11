<?php
namespace Fiserv\Payments\Gateway\Validator\CashApp;

use Fiserv\Payments\Gateway\Config\CashApp\Config;
use Magento\Payment\Gateway\Validator\AbstractValidator;
use Magento\Payment\Gateway\Validator\ResultInterface;

/**
 * Cash App Pay can only be processed in USD.
 */
class CurrencyValidator extends AbstractValidator
{
	/**
	 * @param array $validationSubject
	 * @return ResultInterface
	 */
	public function validate(array $validationSubject)
	{
		$payment = $validationSubject['payment'] ?? null;
		if ($payment === null) {
			return $this->createResult(true);
		}

		$currencies = $this->getCurrencies($payment);
		foreach ($currencies as $currency) {
			if (strtoupper((string) $currency) !== Config::ALLOWED_CURRENCY) {
				return $this->createResult(
					false,
					[__('Cash App Pay can only be processed in USD.')]
				);
			}
		}

		return $this->createResult(true);
	}

	/**
	 * @param \Magento\Payment\Model\InfoInterface $payment
	 * @return array
	 */
	private function getCurrencies($payment): array
	{
		if ($payment instanceof \Magento\Sales\Model\Order\Payment && $payment->getOrder()) {
			$order = $payment->getOrder();
			return array_filter([$order->getBaseCurrencyCode(), $order->getOrderCurrencyCode()]);
		}

		if ($payment instanceof \Magento\Quote\Model\Quote\Payment && $payment->getQuote()) {
			$quote = $payment->getQuote();
			return array_filter([$quote->getBaseCurrencyCode(), $quote->getQuoteCurrencyCode()]);
		}

		return [];
	}
}
