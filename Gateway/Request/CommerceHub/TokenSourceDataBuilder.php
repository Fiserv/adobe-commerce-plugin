<?php
/**
 * Copyright © Magento, Inc. All rights reserved.
 * See COPYING.txt for license details.
 */
namespace Fiserv\Payments\Gateway\Request\CommerceHub;

use Fiserv\Payments\Gateway\Subject\CommerceHub\SubjectReader;
use Fiserv\Payments\Observer\CommerceHub\DataAssignObserver;
use Fiserv\Payments\Gateway\Request\CommerceHub\SessionSourceDataBuilder;
use Fiserv\Payments\Lib\CommerceHub\Model\PaymentToken;
use Fiserv\Payments\Lib\CommerceHub\Model\Card;
use Fiserv\Payments\Model\System\Utils\PaymentTokenUtil;
use Fiserv\Payments\Gateway\Config\CommerceHub\Config;
use Magento\Payment\Gateway\Request\BuilderInterface;
use Magento\Payment\Helper\Formatter;
use Fiserv\Payments\Logger\MultiLevelLogger;

use Magento\Framework\App\Area;
use Magento\Framework\App\State;
use Magento\Framework\Exception\LocalizedException;

/**
 * Token Payment Data Builder
 */
class TokenSourceDataBuilder implements BuilderInterface
{
	use Formatter;

	const TOKEN_SOURCE_KEY = "tokenSource";
	const SESSION_ID_KEY = "sessionId";
	const PAYMENT_TOKEN_SOURCE_TYPE = "PaymentToken";

	/**
	 * @var MultiLevelLogger
	 */
	private $logger;
	
	private $chConfig;

	/**
	 * @var SubjectReader
	 */
	private $subjectReader;

	private $appState;

	/**
	 * @param MultiLevelLogger $logger
	 * @param SubjectReader $subjectReader
	 * @SuppressWarnings(PHPMD.UnusedFormalParameter)
	 */
	public function __construct(
		SubjectReader $subjectReader,
		Config $chConfig,
		State $appState,
		MultiLevelLogger $logger
	) {
		$this->subjectReader = $subjectReader;
		$this->chConfig = $chConfig;
		$this->appState = $appState;
		$this->logger = $logger;
	}

	/**
	 * @inheritdoc
	 */
	public function build(array $buildSubject)
	{
		$paymentDO = $this->subjectReader->readPayment($buildSubject);
		$payment = $paymentDO->getPayment();
		$orderDO = $paymentDO->getOrder();
		$orderIncrementId = $orderDO->getOrderIncrementId();

		// load the gateway token from the server-side vault
		$vaultPaymentToken = $payment->getExtensionAttributes()->getVaultPaymentToken();
		if (!$vaultPaymentToken instanceof \Magento\Vault\Api\Data\PaymentTokenInterface) {
			throw new \Exception
			("Vault payment token not found. Cannot process token payment without a verified vault record.");
		}

		$tokenData = PaymentTokenUtil::getTokenDataFromPersistenceFormat(
			(string)$vaultPaymentToken->getGatewayToken()
		);
		$tokenSource = $payment->getAdditionalInformation(DataAssignObserver::TOKEN_SOURCE_KEY);
		$expMonth = $payment->getAdditionalInformation(DataAssignObserver::EXP_MONTH_KEY);
		$expYear = $payment->getAdditionalInformation(DataAssignObserver::EXP_YEAR_KEY);

		// Normalize expiration year: CommerceHub requires exactly 4 digits.
		// Some stored vault tokens may have a 2-digit year (e.g. "25" instead of "2025").
		if (!empty($expYear) && strlen((string)$expYear) === 2 && ctype_digit((string)$expYear)) {
			$expYear = '20' . $expYear;
		}

		$nameOnCard = '';
		$details = $vaultPaymentToken->getTokenDetails();
		if (!empty($details)) {
			$detailsArray = json_decode($details, true);
			if (isset($detailsArray['nameOnCard'])) {
				$nameOnCard = $detailsArray['nameOnCard'];
			}
		}

		$source = new PaymentToken();
		$source->setSourceType(self::PAYMENT_TOKEN_SOURCE_TYPE);
		$source->setTokenData($tokenData);
		$source->setTokenSource($tokenSource);
		$source->setDeclineDuplicates(false);

		// v1/sessions/completions takes the CVV session as top-level session.sessionId,
		// not source.sessionId, so it is returned separately for the composite to place.
		$sessionId = null;
		if ($this->chConfig->isVaultCvvEnabled() && !$this->isAdminArea())
		{
			$sessionId = $payment->getAdditionalInformation(DataAssignObserver::SESSION_ID_KEY);
			if (empty($sessionId))
			{
				throw new \Exception("CVV is required but no SessionId was found.");
			}
		}

		$card = new Card();
		$card->setExpirationMonth($expMonth);
		$card->setExpirationYear($expYear);
		if($nameOnCard) {
			$card->setNameOnCard($nameOnCard);
		}

		$source->setCard($card);	

		$this->logger->logDebug(3, "Token Source Data Builder:\n" . $source->__toString(), "Order ID: $orderIncrementId");

		$result = [ self::TOKEN_SOURCE_KEY => $source ];
		if (!empty($sessionId)) {
			$result[self::SESSION_ID_KEY] = $sessionId;
		}

		return $result;
	}

	private function isAdminArea(): bool
	{
		try {
			return $this->appState->getAreaCode() === Area::AREA_ADMINHTML;
		} catch (LocalizedException $exception) {
			return false;
		}
	}
}
